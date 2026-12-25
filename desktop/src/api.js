function loadBookSessions() {
  try {
    const map = JSON.parse(localStorage.getItem(BOOK_SESSIONS_KEY) || '{}')
    return map && typeof map === 'object' && !Array.isArray(map) ? map : {}
  } catch { return {} }
}

function saveBookSessions(map) {
  try { localStorage.setItem(BOOK_SESSIONS_KEY, JSON.stringify(map)) } catch (err) { /* ignore */ }
}

// 窗口内同一本书只发出一个建会话请求，兼容 StrictMode 和快速切走再切回。
const pendingSessions = new Map()

async function ensureBookSession(book, cwd, profile) {
  const key = JSON.stringify([profile || '', book, cwd])
  if (pendingSessions.has(key)) return pendingSessions.get(key)
  const request = startBookSession(book, cwd, profile)
  pendingSessions.set(key, request)
  try {
    return await request
  } finally {
    pendingSessions.delete(key)
  }
}

function extractSessionRoute(resumed) {
  if (!resumed || typeof resumed !== 'object') return null
  const route = resumed.route || (resumed.model && typeof resumed.model === 'object' ? resumed.model : null)
  const provider = String((route && route.provider) || resumed.provider || '')
  const model = typeof resumed.model === 'string'
    ? resumed.model
    : String((route && route.model) || resumed.model_name || '')
  return model ? { provider, model } : null
}

async function startBookSession(book, cwd, profile) {
  const map = loadBookSessions()
  // 会话绑定按「智能体 + 主体」分开存：换智能体不会复用别人的会话。
  const key = (profile ? profile + '|' : '') + book
  const record = map[key]
  const owner = profile ? { profile } : {}
  if (record && record.stored) {
    try {
      const resumed = await host.request('session.resume', { session_id: record.stored, ...owner })
      const runtime = resumed && resumed.session_id ? resumed.session_id : record.runtime
      map[key] = { runtime, stored: record.stored }
      saveBookSessions({ ...loadBookSessions(), [key]: map[key] })
      return { ...map[key], fresh: false, resumedRoute: extractSessionRoute(resumed) }
    } catch (err) { /* stored session gone: fall through and create a new one */ }
  }
  const created = await host.request('session.create', {
    cols: 120,
    cwd,
    source: 'desktop',
    title: '写作台·' + (book === REFERENCE_SESSION_KEY ? '素材库' : book),
    ...owner
  })
  if (!created?.session_id) throw new Error('宿主未返回会话 ID')
  map[key] = { runtime: created.session_id, stored: created.stored_session_id }
  saveBookSessions({ ...loadBookSessions(), [key]: map[key] })
  return { ...map[key], fresh: true, resumedRoute: null }
}

function messageText(message) {
  if (typeof message.text === 'string' && message.text !== '') return message.text
  const content = message.content
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter(part => part && part.type === 'text' && typeof part.text === 'string')
      .map(part => part.text)
      .join('\n')
  }
  return ''
}

async function readBookHistory(sessionId) {
  const result = await host.request('session.history', { session_id: sessionId })
  const messages = result && Array.isArray(result.messages) ? result.messages : []
  return messages
    .filter(message => message && (message.role === 'user' || message.role === 'assistant'))
    .filter(message => !message.display_kind)
    .map(message => ({ role: message.role, text: messageText(message) }))
    .filter(message => message.text.trim() !== '')
}


async function api(path, init = {}) {
  // 插件自己的后端：走 SDK 的 host.rest（命名空间由宿主注入，天然限定在
  // /api/plugins/ink 下）。老的 window.hermesDesktop.api 只在没有 rest 时兜底。
  const body = init.body ? (typeof init.body === 'string' ? JSON.parse(init.body) : init.body) : undefined
  const method = init.method || 'GET'
  const options = { method, ...(body !== undefined ? { body } : {}) }
  if (host && typeof host.rest === 'function') {
    return await host.rest(path, options)
  }
  const bridge = typeof window !== 'undefined' ? window.hermesDesktop : null
  if (bridge && typeof bridge.api === 'function') {
    return await withFallback(base => bridge.api({ path: base + path, ...options }))
  }
  return await withFallback(async base => {
    const res = await fetch(base + path, { method, ...(body !== undefined ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) })
    if (!res.ok) throw Object.assign(new Error((await res.text()) || res.statusText), { status: res.status })
    return res.json()
  })
}

/** 命名空间兜底：先试上次成功的基址，404/未知插件时换另一个再试一次。 */
function missingRoute(err) {
  const { status, message } = apiError(err)
  // 素材、书目等资源也会返回 404，此时不要把同一请求重发给旧插件。
  if (status && status !== 404 && status !== 400) return false
  if (/unknown plugin|no such plugin|plugin not found/i.test(message)) return true
  if (status === 404 && !message) return true
  return (!status || status === 404) && /^(?:not found|request failed with status code 404)$/i.test(message)
}

async function withFallback(run) {
  const order = [API].concat(API_BASES.filter(base => base !== API))
  let last = null
  for (const base of order) {
    try {
      const out = await run(base)
      API = base
      return out
    } catch (err) {
      last = err
      if (!missingRoute(err)) throw err
    }
  }
  throw last || new Error('plugin api unavailable')
}

/** 宿主级 REST（/api/model/* 这类不属于插件命名空间的接口）。 */
async function hostApi(path) {
  const bridge = typeof window !== 'undefined' ? window.hermesDesktop : null
  if (!bridge || typeof bridge.api !== 'function') throw new Error('host api unavailable')
  return await bridge.api({ path, method: 'GET' })
}


function fileURL(workspace, path, stamp = '') {
  return '/file?ws=' + encodeURIComponent(workspace) + '&path=' + encodeURIComponent(path)
    + (stamp ? '&if_stamp=' + encodeURIComponent(stamp) : '')
}

// fetch 保留 status，Electron 有时只传回带远程方法名和 HTTP 状态的 message。
function apiError(err) {
  const raw = String(err?.message || (typeof err === 'string' ? err : '')).trim()
    .replace(/^(?:Error:\s*)?Error invoking remote method ['"][^'"]+['"]:\s*/i, '')
    .replace(/^Error:\s*/i, '')
  // 允许 “409: …” 和 “HTTP 409 Conflict: …”，保留 “409 章.md” 等普通文件名。
  const prefix = raw.match(/^HTTP(?:\/[\d.]+)?\s+([45]\d\d)\b\s*:?\s*/i)
    || raw.match(/^([45]\d\d)(?=\s*[:{]|$|\s+(?:Not Found|Conflict)\b)\s*:?\s*/i)
  const status = Number(err?.status || err?.statusCode || prefix?.[1]) || 0
  let detail = err?.detail || (prefix ? raw.slice(prefix[0].length) : raw)
  if (typeof detail === 'string' && detail.endsWith('}') && detail.includes('{')) {
    try {
      const data = JSON.parse(detail.slice(detail.indexOf('{')))
      detail = data.detail || data.message || detail
    } catch { /* 普通文本也可能含花括号。 */ }
  }
  if (Array.isArray(detail)) detail = detail.map(item => item?.msg).filter(Boolean).join('，')
  const message = typeof detail === 'string' ? detail.trim() : ''
  return { status, message, reason: message || (status ? '请求失败（HTTP ' + status + '）' : '请求失败，请重试') }
}

function errorMessage(err) {
  const { status, message, reason } = apiError(err)
  if ((status === 404 || !status) && /plugin not found/i.test(message || reason)) {
    return '当前聚焦的智能体/连接未启用 Ink 插件（Plugin not found），请先在左侧切换到已启用 Ink 的智能体会话后再点刷新。'
  }
  return reason
}

function importFeedback(err) {
  const { status, message, reason } = apiError(err)
  // 只有素材导入接口的 409 表示保留了项目副本。旧宿主可能只转发 detail。
  const conflict = '项目里已有同名但内容不同的素材，已保留原文件'
  if (status === 409 || (!status && message === conflict)) {
    const notice = !message || /^(?:Conflict$|\{)/i.test(message) ? conflict : message
    return { notice, error: null }
  }
  return { notice: '', error: '导入失败：' + reason }
}

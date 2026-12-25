import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { loadDesktop } from './desktop-loader.mjs'

const first = '月港/正文/第001章.md'
const second = '月港/正文/第002章.md'

const conflictText = '项目里已有同名但内容不同的素材，已保留原文件'
const conflictBody = JSON.stringify({ detail: conflictText })
const ipcError = (status, body) => new Error("Error invoking remote method 'hermes:api': Error: " + status + ': ' + body)

test('素材导入时，Electron、HTTP 和直接返回的同名保护都只显示提示', () => {
  const { errorMessage, importFeedback } = loadDesktop()
  for (const err of [
    ipcError(409, conflictBody),
    new Error('HTTP 409 Conflict: ' + conflictBody),
    new Error('409: ' + conflictBody),
    new Error('409 Conflict: ' + conflictBody),
    Object.assign(new Error(conflictBody), { status: 409 }),
    { detail: conflictText, status: '409' },
    { detail: conflictText },
    conflictBody
  ]) {
    assert.equal(errorMessage(err), conflictText)
    assert.deepEqual(importFeedback(err), { notice: conflictText, error: null })
  }
})

test('导入的其他错误保留可读原因，普通消息里的数字不会被当成状态码', () => {
  const { importFeedback, errorMessage } = loadDesktop()
  for (const [err, message] of [
    [ipcError(413, '{"detail":"单条素材大于 2 MiB，请拆分后导入"}'), '单条素材大于 2 MiB，请拆分后导入'],
    [ipcError(500, '服务不可用'), '服务不可用'],
    [new Error('无法读取第409章.md'), '无法读取第409章.md'],
    [{ detail: '缺少目标书目', message: 'Bad Request' }, '缺少目标书目'],
    [new Error('HTTP 400: ' + JSON.stringify({ detail: '请检查 {卷名} 和 "标题"' })), '请检查 {卷名} 和 "标题"']
  ]) {
    assert.equal(errorMessage(err), message)
    assert.deepEqual(importFeedback(err), { notice: '', error: '导入失败：' + message })
  }
})

test('旧桌面桥收到 409 不重复发起导入，真实 404 仍能回退旧路由', async () => {
  const requests = []
  const { api, importFeedback } = loadDesktop({ host: {}, window: { hermesDesktop: {
    async api({ path }) {
      requests.push(path)
      if (path.endsWith('/reference/import')) throw ipcError(409, '{"detail":"已保留原文件 404.md"}')
      if (path === '/api/plugins/ink/tree') throw ipcError(404, '{"detail":"Not Found"}')
      return { entries: [] }
    }
  } } })
  await assert.rejects(api('/reference/import', { method: 'POST' }), err => {
    assert.equal(importFeedback(err).notice, '已保留原文件 404.md')
    return true
  })
  assert.deepEqual(await api('/tree'), { entries: [] })
  assert.deepEqual(requests, ['/api/plugins/ink/reference/import', '/api/plugins/ink/tree', '/api/plugins/oh-story/tree'])
})

test('仅有状态码时仍显示中文保护提示，其他失败不误报保护', () => {
  const { importFeedback } = loadDesktop()
  for (const err of [{ status: 409 }, new Error('HTTP 409 Conflict'), ipcError(409, '{"detail":')]) {
    assert.deepEqual(importFeedback(err), { notice: conflictText, error: null })
  }
  assert.equal(importFeedback(new Error('409 章.md 无法读取')).error, '导入失败：409 章.md 无法读取')
  assert.equal(importFeedback(ipcError(500, conflictBody)).error, '导入失败：' + conflictText)
  assert.equal(importFeedback(ipcError(422, '{"detail":[{"msg":"缺少书名"}]}')).error, '导入失败：缺少书名')
})

test('找不到素材属于资源缺失，HTTP 和桌面桥都保留原因，不往旧接口重发导入', async () => {
  const body = JSON.stringify({ detail: '找不到该素材' })
  for (const bridge of [false, true]) {
    const requests = []
    const { api, importFeedback } = loadDesktop({
      host: {},
      window: bridge ? { hermesDesktop: { async api({ path }) {
        requests.push(path)
        throw ipcError(404, body)
      } } } : {},
      async fetch(path) {
        requests.push(path)
        return { ok: false, status: 404, text: async () => body }
      }
    })
    await assert.rejects(api('/reference/import', { method: 'POST' }), err => {
      assert.equal(importFeedback(err).error, '导入失败：找不到该素材')
      return true
    })
    assert.deepEqual(requests, ['/api/plugins/ink/reference/import'])
  }
})

test('不同宿主的路由缺失提示仍能触发旧插件路径回退', async () => {
  for (const err of [new Error('404 Not Found'), new Error('Request failed with status code 404'),
    ipcError(400, 'Unknown plugin: ink'), { status: 404 }]) {
    const { api } = loadDesktop({ host: {}, window: { hermesDesktop: {
      async api({ path }) {
        if (path === '/api/plugins/ink/tree') throw err
        return path
      }
    } } })
    assert.equal(await api('/tree'), '/api/plugins/oh-story/tree')
  }
})

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function file(path, content, revision = content) {
  return { path, content, revision, stamp: 's' + revision }
}

test('技能选择器仅展示真正注册的技能', () => {
  const { INK_SKILLS } = loadDesktop()
  const bundled = readdirSync(new URL('../skills/ink/', import.meta.url), { withFileTypes: true })
    .filter(row => row.isDirectory()).map(row => row.name).sort()
  assert.deepEqual(INK_SKILLS.map(row => row.name).sort(), bundled)
})

test('书名带章节号时不影响当前章号，文件顺序和导航按数值排序', () => {
  const { chapterNav, groupFiles } = loadDesktop()
  const entries = ['正文/第10章.md', '正文/第2章.md', '大纲/第2章.md', '正文/第9章.md', '正文/草稿.txt']
    .map(display => ({ path: '第11章的秘密/' + display, display }))
  assert.deepEqual(groupFiles(entries).map(([name]) => name), ['大纲', '正文'])
  assert.deepEqual(chapterNav(entries, entries[3].path), {
    index: 1, total: 3, prev: entries[1].path, next: entries[0].path
  })
  assert.equal(chapterNav(entries, entries[2].path).index, undefined)
})

test('分卷同号时按路径选取审校记录，旧记录没有路径也能打开', () => {
  const { analysisFor, chapterNoOf } = loadDesktop()
  const rows = [{ chapter: 1, path: '正文/上卷/第001章.md' }, { chapter: 1, path: '正文/下卷/第001章.md' }, { chapter: 2 }]
  assert.equal(analysisFor(rows, 1, rows[1].path), rows[1])
  assert.equal(analysisFor(rows, 1, '正文/第001章.md'), null)
  assert.equal(analysisFor(rows, 2, '正文/第002章.md'), rows[2])
  assert.equal(chapterNoOf('第 014 章 夜航'), 14)
})

test('Markdown 展示追踪表格、代码和正文，保留原文中的尖括号', () => {
  const { renderMarkdown } = loadDesktop()
  const html = renderMarkdown('# 夜航\n\n| 章 | 氛围 |\n| --- | --- |\n| 1 | **暗** |\n\n~~~\n# <灯>\n~~~\n- 一行')
  assert.match(html, /<h1>夜航<\/h1>/)
  assert.match(html, /<th>氛围<\/th>/)
  assert.match(html, /<td><strong>暗<\/strong><\/td>/)
  assert.match(html, /<pre><code># &lt;灯&gt;<\/code><\/pre>/)
  assert.match(html, /<ul>\n<li>一行<\/li>\n<\/ul>/)
  assert.equal(renderMarkdown('`*星*`'), '<p><code>*星*</code></p>')
  assert.equal(renderMarkdown('~~~\n未结束'), '<pre><code>未结束</code></pre>')
})

test('轮询变更只更新当前文件，不覆盖已有草稿', () => {
  const { syncPage, diskPage, fileURL } = loadDesktop()
  const base = diskPage(file(first, '旧'))
  const edit = { ...base, content: '草稿' }
  assert.equal(syncPage(edit, { unchanged: true }), edit)
  assert.equal(syncPage(edit, file(second, '二章')), edit)
  assert.equal(syncPage(base, file(first, '新')).content, '新')
  assert.equal(syncPage(edit, file(first, '旧', 'r2')).revision, 'r2')
  const clash = syncPage(edit, file(first, '智能体的版本'))
  assert.equal(clash.content, '草稿')
  assert.equal(clash.conflict.content, '智能体的版本')
  assert.equal(syncPage(clash, file(first, '草稿')).conflict, null)
  const query = new URL(fileURL('novel', '月港/# 1&2.md', 'r-1'), 'https://local.test').searchParams
  assert.equal(query.get('path'), '月港/# 1&2.md')
  assert.equal(query.get('if_stamp'), 'r-1')
})

test('异步会话创建乱序完成时，分别保留每本书与智能体的记录', async () => {
  const gate = deferred()
  const storage = new Map()
  const desktop = loadDesktop({
    host: { request: async (method, args) => {
      if (args.title === '写作台·月港') await gate.promise
      return { session_id: args.title, stored_session_id: args.title }
    } },
    localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) }
  })
  const a = desktop.ensureBookSession('月港', '月港', 'writer')
  await desktop.ensureBookSession('雪城', '雪城', '')
  gate.resolve()
  await a
  assert.deepEqual(Object.keys(JSON.parse(storage.get('ink.book-sessions.v1'))).sort(), ['writer|月港', '雪城'])
})

test('同一本书的重复会话请求只创建一次，切换 profile 时提示词与会话独立', async () => {
  const pending = deferred()
  const requests = []
  const desk = loadDesktop({
    host: { request: async (type, data) => {
      requests.push([type, data.profile])
      await pending.promise
      return { session_id: data.profile || 'default', stored_session_id: 'history' }
    } },
    localStorage: { getItem: () => 'null', setItem() {} }
  })
  const calls = ['writer', 'writer', 'editor'].map(profile => desk.ensureBookSession('月港', 'path', profile))
  pending.resolve()
  const sessions = await Promise.all(calls)
  assert.deepEqual(requests, [['session.create', 'writer'], ['session.create', 'editor']])
  assert.deepEqual(sessions.map(s => s.runtime), ['writer', 'writer', 'editor'])
})

// 只模拟状态槽、引用与副作用生命周期。测试直接调用 useManuscript 和真实文件请求逻辑。
function editor(rest) {
  const slots = [], effects = new Map(), timers = new Map()
  let index = 0, error
  const events = { addEventListener() {}, removeEventListener() {} }
  const env = {
    host: { rest }, window: { ...events, confirm: () => true }, document: events,
    useState(value) {
      const i = index++
      if (!(i in slots)) slots[i] = typeof value === 'function' ? value() : value
      return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
    },
    useRef(value) { return slots[index++] ??= { current: value } },
    useCallback: fn => fn,
    useEffect(fn, deps) {
      const i = index++
      const previous = effects.get(i)
      if (previous && deps.every((value, i) => typeof value === 'function' || previous.deps[i] === value)) return
      previous?.cleanup?.()
      effects.set(i, { deps, cleanup: fn() })
    },
    setInterval(fn) { timers.set(fn, fn); return fn },
    clearInterval(fn) { timers.delete(fn) },
    setTimeout() {}, clearTimeout() {}
  }
  const { useManuscript, manuscriptDrafts } = loadDesktop(env)
  const render = () => {
    index = 0
    return useManuscript('novel', '月港', value => { error = value }, () => {})
  }
  return {
    render, manuscriptDrafts, error: () => error,
    poll: () => Promise.all([...timers.values()].map(fn => fn())),
    dispose: () => { for (const effect of effects.values()) effect.cleanup?.() }
  }
}

test('先点第一章后点第二章，即使第一章最后到达也保持第二章', async () => {
  const gate = deferred()
  const desk = editor(path => path.includes('001') ? gate.promise : file(second, '二章'))
  const request = desk.render().open(first)
  await desk.render().open(second)
  gate.resolve(file(first, '一章'))
  await request
  assert.equal(desk.render().page.path, second)
  assert.equal(desk.render().page.content, '二章')
  desk.dispose()
})

test('打开新章较慢时点回当前章，取消原来的打开请求', async () => {
  const gate = deferred()
  const desk = editor(path => path.includes('002') ? gate.promise : file(first, '一章'))
  await desk.render().open(first)
  const request = desk.render().open(second)
  await desk.render().open(first)
  gate.resolve(file(second, '二章'))
  await request
  assert.equal(desk.render().page.path, first)
  desk.dispose()
})

test('草稿切走再回来仍在，保存期间继续输入不会误报已保存', async () => {
  const gate = deferred()
  const calls = []
  const desk = editor(async (path, options) => {
    if (options.method === 'PUT') {
      calls.push(options.body)
      return gate.promise
    }
    return path.includes('001') ? file(first, '一章') : file(second, '二章')
  })
  await desk.render().open(first)
  desk.render().edit('第一版草稿\n第二行')
  await desk.render().open(second)
  await desk.render().open(first)
  assert.equal(desk.render().page.content, '第一版草稿\n第二行')
  assert.equal(desk.manuscriptDrafts.size, 1)
  const request = desk.render().commit('save')
  desk.render().edit('继续写了一段')
  assert.equal(await desk.render().commit('save'), false)
  gate.resolve({ revision: 'r2', stamp: 's2' })
  assert.equal(await request, true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].expected_revision, '一章')
  assert.equal(desk.render().page.saved, '第一版草稿\n第二行')
  assert.equal(desk.render().page.content, '继续写了一段')
  assert.equal(desk.render().dirty, true)
  assert.equal(desk.render().justSaved, false)
  desk.dispose()
})

test('慢轮询不会覆盖刚刚保存的版本，冲突时可另存再载入', async () => {
  const gate = deferred()
  const writes = []
  let poll = 0
  const desk = editor(async (path, options) => {
    if (options.method === 'PUT') {
      writes.push(options.body)
      return { revision: 'r2', stamp: 's2' }
    }
    if (path.includes('if_stamp=')) return ++poll === 1 ? gate.promise : file(first, '编辑器外修改', 'r3')
    return file(first, '原稿', 'r1')
  })
  await desk.render().open(first)
  desk.render().edit('我的草稿')
  const request = desk.poll()
  await desk.render().commit('save')
  gate.resolve(file(first, '原稿', 'r1'))
  await request
  assert.equal(desk.render().page.content, '我的草稿')
  desk.render().edit('再改一段')
  await desk.poll()
  assert.equal(desk.render().page.conflict.revision, 'r3')
  assert.equal(await desk.render().commit('save'), false)
  assert.equal(await desk.render().commit('restore', '历史版本.md'), false)
  const copy = await desk.render().commit('copy')
  assert.ok(copy.startsWith('月港/草稿/'))
  assert.equal(writes.at(-1).expected_revision, '')
  assert.equal(writes.at(-1).content, '再改一段')
  desk.render().useDisk()
  assert.equal(desk.render().page.content, '编辑器外修改')
  assert.equal(desk.manuscriptDrafts.size, 0)
  desk.dispose()
})

test('文件被移走时保留内容，重新创建只允许写入空路径', async () => {
  let moved = false
  let expected
  const desk = editor(async (path, options) => {
    if (options.method === 'PUT') {
      expected = options.body.expected_revision
      return { revision: 'new', stamp: 'snew' }
    }
    if (moved) throw Object.assign(new Error('文件不存在'), { status: 404 })
    return file(first, '一章')
  })
  await desk.render().open(first)
  desk.render().edit('正在修改的文字')
  moved = true
  await desk.poll()
  assert.equal(desk.render().page.conflict.missing, true)
  assert.equal(desk.render().page.content, '正在修改的文字')
  assert.equal(await desk.render().commit('overwrite'), true)
  assert.equal(expected, '')
  assert.equal(desk.render().dirty, false)
  await desk.poll()
  desk.render().useDisk()
  assert.equal(desk.render().page.path, null)
  assert.equal(desk.manuscriptDrafts.size, 0)
  desk.dispose()
})

test('首次保存即收到冲突时保留草稿，确认覆盖时校验最新磁盘版本', async () => {
  let revision = 'r1'
  const desk = editor(async (path, options) => {
    if (options.method === 'PUT') {
      if (options.body.expected_revision === 'r1') {
        revision = 'r2'
        throw new Error('409')
      }
      assert.equal(options.body.expected_revision, 'r2')
      return { revision: 'r3', stamp: 's3' }
    }
    return file(first, revision, revision)
  })
  await desk.render().open(first)
  desk.render().edit('草稿')
  assert.equal(await desk.render().commit('save'), false)
  assert.equal(desk.render().page.conflict.content, 'r2')
  assert.equal(desk.render().page.content, '草稿')
  assert.equal(await desk.render().commit('overwrite'), true)
  assert.equal(desk.render().page.revision, 'r3')
  assert.equal(desk.render().dirty, false)
  desk.dispose()
})

test('countHan 覆盖 U+4E00–U+9FFF，renderMarkdown 支持分隔线与删除线', () => {
  const { countHan, renderMarkdown } = loadDesktop()
  assert.equal(countHan('灯塔 abc \u9fff!'), 3)
  const html = renderMarkdown('前 ~~旧词 <x>~~ 后\n\n---\n\n结束')
  assert.match(html, /<del>旧词 &lt;x&gt;<\/del>/)
  assert.match(html, /<hr>/)
})

test('findMatches / replaceMatch / replaceAllMatches 精确匹配并保持不区分大小写', () => {
  const { findMatches, replaceMatch, replaceAllMatches } = loadDesktop()
  const text = 'Alpha 灯塔 alpha ALPHA'
  const hits = findMatches(text, 'alpha')
  assert.equal(hits.length, 3)
  assert.deepEqual(findMatches(text, ''), [])
  const one = replaceMatch(text, hits[1], 'Beta')
  assert.equal(one.content, 'Alpha 灯塔 Beta ALPHA')
  assert.equal(one.nextCursor, hits[1].start + 4)
  const all = replaceAllMatches('Alpha 灯塔 alpha 尾声', 'alpha', 'Omega')
  assert.equal(all.count, 2)
  assert.equal(all.content, 'Omega 灯塔 Omega 尾声')
})

test('草稿快照可跨实例恢复并在保存后清除', () => {
  const store = new Map()
  const localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)) },
    removeItem: key => { store.delete(key) }
  }
  const firstDesk = loadDesktop({ localStorage })
  firstDesk.manuscriptDrafts.set('novel/' + first, {
    path: first, content: '崩溃前草稿', saved: '原稿', revision: 'r1', stamp: 's1', readonly: false, conflict: null
  })
  assert.equal(firstDesk.saveDraftSnapshot(), true)
  assert.ok(store.has('ink.drafts.v1'))

  const secondDesk = loadDesktop({ localStorage })
  assert.equal(secondDesk.manuscriptDrafts.size, 0)
  assert.equal(secondDesk.restoreDraftSnapshot(), 1)
  assert.equal(secondDesk.manuscriptDrafts.get('novel/' + first).content, '崩溃前草稿')

  secondDesk.manuscriptDrafts.clear()
  assert.equal(secondDesk.saveDraftSnapshot(), true)
  assert.equal(store.has('ink.drafts.v1'), false)
})

test('extractSessionRoute 与 ensureBookSession 区分新建与恢复会话的模型信息', async () => {
  const storage = new Map([
    ['ink.book-sessions.v1', JSON.stringify({ 月港: { runtime: 'rt1', stored: 'st1' } })]
  ])
  const desk = loadDesktop({
    host: {
      request: async (method, args) => {
        if (method === 'session.resume') {
          return { session_id: 'rt1', route: { provider: 'demo', model: 'm-resumed' } }
        }
        return { session_id: 'rt2', stored_session_id: 'st2' }
      }
    },
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storage.set(key, String(value)) }
    }
  })
  assert.deepEqual(desk.extractSessionRoute({ model: 'm1', provider: 'p1' }), { provider: 'p1', model: 'm1' })
  assert.equal(desk.extractSessionRoute({}), null)

  const resumed = await desk.ensureBookSession('月港', '/novel/月港', '')
  assert.equal(resumed.fresh, false)
  assert.deepEqual(resumed.resumedRoute, { provider: 'demo', model: 'm-resumed' })

  const created = await desk.ensureBookSession('雪城', '/novel/雪城', '')
  assert.equal(created.fresh, true)
  assert.equal(created.resumedRoute, null)
})

test('desktop/src 每个模块都能独立解析，核心组件与 inkIcon 均位于模块顶层', () => {
  const srcDir = new URL('../desktop/src/', import.meta.url)
  const files = readdirSync(srcDir).filter(name => name.endsWith('.js')).sort()
  assert.ok(files.length >= 7)
  for (const name of files) {
    const code = readFileSync(new URL(name, srcDir), 'utf8').replace(/^export default /m, 'const _default = ')
    assert.doesNotThrow(() => new Function(code), `模块 ${name} 无法独立解析，可能存在跨文件截断`)
  }
  const desk = loadDesktop({ jsx: (type, props) => ({ type, props }) })
  for (const key of ['inkIcon', 'ProjectFileNav', 'ReferenceNav', 'ToolPanel', 'ChatLog', 'FindReplaceBar', 'BrowseDialog', 'Workbench']) {
    assert.equal(typeof desk[key], 'function', `${key} 应位于模块顶层`)
  }
  assert.equal(desk.inkIcon('pen').type, 'svg')
})

test('Workbench 顶层渲染烟雾测试（不触发 ReferenceError）', () => {
  const slots = []
  let idx = 0
  const noop = () => {}
  const events = { addEventListener: noop, removeEventListener: noop }
  const jsx = (type, props, key) => ({ type, props, key })
  const desk = loadDesktop({
    jsx,
    jsxs: jsx,
    host: { rest: async () => ({ entries: [] }), request: async () => ({}), onEvent: () => noop, navigate: noop },
    window: { ...events, confirm: () => true },
    document: events,
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    useState(init) {
      const i = idx++
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
      return [slots[i], noop]
    },
    useRef(init) {
      const i = idx++
      return (slots[i] ??= { current: init })
    },
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect: noop
  })
  const tree = desk.Workbench()
  assert.equal(tree.type, 'div')
  assert.equal(tree.props.className, 'ink-host')
})

test('errorMessage 对 404 / Plugin not found 返回中文引导且不误伤普通 404 或其他状态码', () => {
  const { errorMessage } = loadDesktop()
  const friendly = '当前聚焦的智能体/连接未启用 Ink 插件（Plugin not found），请先在左侧切换到已启用 Ink 的智能体会话后再点刷新。'
  for (const err of [
    ipcError(404, '{"detail":"Plugin not found"}'),
    new Error('HTTP 404 Not Found: {"detail":"Plugin not found"}'),
    Object.assign(new Error('Plugin not found'), { status: 404 }),
    { status: 404, detail: 'plugin not found' },
    new Error('Plugin not found')
  ]) {
    assert.equal(errorMessage(err), friendly)
  }
  assert.equal(errorMessage(ipcError(404, '{"detail":"找不到该素材"}')), '找不到该素材')
  assert.equal(errorMessage(ipcError(500, '{"detail":"Plugin not found"}')), 'Plugin not found')
})

test('Workbench 会话建连遇到网关未连接时自动重试并在恢复后清除错误，同时渲染可点击的重试按钮', async () => {
  const slots = []
  const effectDeps = []
  const cleanups = []
  const pendingEffects = []
  const scheduled = []
  let idx = 0
  let effectIdx = 0
  let attempts = 0
  const noop = () => {}
  const events = { addEventListener: noop, removeEventListener: noop }
  const jsx = (type, props, key) => ({ type, props, key })
  const findNodes = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out
    if (Array.isArray(node)) {
      for (const item of node) findNodes(item, pred, out)
      return out
    }
    if (pred(node)) out.push(node)
    if (node.props && node.props.children) findNodes(node.props.children, pred, out)
    return out
  }

  let rerender = false
  const host = {
    rest: async () => ({ entries: [] }),
    async request(method) {
      if (method === 'session.create') {
        attempts += 1
        if (attempts === 1) throw new Error('Hermes gateway is not connected')
        return { session_id: 'rt-ok', stored_session_id: 'st-ok' }
      }
      if (method === 'session.history') return { messages: [] }
      return {}
    },
    onEvent: () => noop,
    navigate: noop
  }
  const desk = loadDesktop({
    jsx,
    jsxs: jsx,
    host,
    window: { ...events, confirm: () => true },
    document: { ...events, getElementById: () => null, createElement: () => ({ id: '', textContent: '' }), head: { appendChild: noop } },
    localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
    setTimeout(fn, delay) {
      const handle = { fn, delay, cleared: false }
      scheduled.push(handle)
      return handle
    },
    clearTimeout(handle) {
      if (handle) handle.cleared = true
    },
    useState(init) {
      const i = idx++
      if (!(i in slots)) slots[i] = typeof init === 'function' ? init() : init
      const setState = val => {
        slots[i] = typeof val === 'function' ? val(slots[i]) : val
        rerender = true
      }
      return [slots[i], setState]
    },
    useRef(init) {
      const i = idx++
      return (slots[i] ??= { current: init })
    },
    useCallback: fn => fn,
    useMemo: fn => fn(),
    useEffect(fn, deps) {
      const i = effectIdx++
      const prev = effectDeps[i]
      const changed = !prev || !deps || deps.length !== prev.length || deps.some((v, k) => !Object.is(v, prev[k]))
      if (changed) {
        effectDeps[i] = deps
        pendingEffects.push({ i, fn })
      }
    }
  })

  const render = () => {
    idx = 0
    effectIdx = 0
    rerender = false
    const tree = desk.Workbench()
    const effects = pendingEffects.splice(0)
    for (const { i, fn } of effects) {
      if (cleanups[i]) cleanups[i]()
      const ret = fn()
      cleanups[i] = typeof ret === 'function' ? ret : null
    }
    return tree
  }
  const flush = async () => {
    for (let k = 0; k < 6; k++) await Promise.resolve()
  }

  let tree = render()
  // 找到 book 并触发建连（初始渲染无 book，通过手动传入或模拟 sessionOwner = '月港'）
  // 直接通过状态槽设置 book 与 leftView 为 reference（sessionOwner = REFERENCE_SESSION_KEY）
  const refButtons = findNodes(tree, n => n.type === 'button' && n.props?.children === '素材库')
  assert.ok(refButtons.length >= 1)
  refButtons[0].props.onClick()
  tree = render()
  await flush()

  // 第一次建连应失败并进入自动重试状态
  assert.equal(attempts, 1)
  assert.equal(scheduled.length, 1)
  assert.equal(scheduled[0].delay, 2000)

  tree = render()
  const warns = findNodes(tree, n => n.props?.className === 'ink-chat-warn')
  assert.equal(warns.length, 1)
  const warnChildren = warns[0].props.children
  assert.ok(String(warnChildren[0]).includes('网关重连中，稍后自动重试'))
  const retryBtns = findNodes(warns[0], n => n.type === 'button' && n.props?.children === '重试')
  assert.equal(retryBtns.length, 1)

  // 执行自动重试回调，第二次建连成功并清除错误
  scheduled[0].fn()
  await flush()
  assert.equal(attempts, 2)
  tree = render()
  assert.equal(findNodes(tree, n => n.props?.className === 'ink-chat-warn').length, 0)

  // 手动点击「重试」按钮会触发重新建连（模拟再次出现错误后点击重试）
  attempts = 0
  const retryTrigger = () => {
    // 切换回项目再切回素材库触发一次失败，然后点重试按钮
    const projBtns = findNodes(tree, n => n.type === 'button' && n.props?.children === '项目')
    if (projBtns[0]) projBtns[0].props.onClick()
    tree = render()
    const rb = findNodes(tree, n => n.type === 'button' && n.props?.children === '素材库')
    if (rb[0]) rb[0].props.onClick()
    tree = render()
  }
  retryTrigger()
  await flush()
  assert.equal(attempts, 1)
  tree = render()
  const manualBtn = findNodes(tree, n => n.type === 'button' && n.props?.children === '重试')[0]
  assert.ok(manualBtn)
  const prevTimer = scheduled[scheduled.length - 1]
  manualBtn.props.onClick()
  tree = render()
  assert.equal(prevTimer.cleared, true)
  await flush()
  assert.equal(attempts, 2)
  tree = render()
  assert.equal(findNodes(tree, n => n.props?.className === 'ink-chat-warn').length, 0)

  // 清理残留定时器回调
  for (const fn of cleanups) {
    if (fn) fn()
  }
  assert.equal(rerender, true)
})

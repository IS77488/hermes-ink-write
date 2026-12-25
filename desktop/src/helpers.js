/* ── upstream file-tree helpers (file-tree.ts) ─────────────────────────────── */

function flatten(entries, out = []) {
  for (const entry of entries || []) {
    if (entry.dir) flatten(entry.children, out)
    else out.push({ path: entry.path, bytes: entry.size || 0 })
  }
  return out
}

const basename = path => path.split('/').at(-1) || path
const dirname = path => (path.includes('/') ? path.split('/').slice(0, -1).join('/') : '')


const fmtNum = value => {
  const n = Number(value) || 0
  if (n >= 1000000) return (n / 1000000).toFixed(1) + 'M'
  if (n >= 1000) return (n / 1000).toFixed(1) + 'k'
  return String(n)
}

function splitAux(raw) {
  const cut = raw.indexOf('|')
  return cut < 0 ? [raw, ''] : [raw.slice(0, cut), raw.slice(cut + 1)]
}

function modelsFor(providers, id) {
  const entry = providers.find(item => item.id === id)
  if (!entry) return []
  const listed = Array.isArray(entry.models) ? entry.models : []
  return entry.model && !listed.includes(entry.model) ? [entry.model, ...listed] : listed
}

function nextAux(providers, { auxProvider, auxModelName }, id) {
  const entry = id && providers.find(item => item.id === id)
  if (!entry) return ''
  const models = modelsFor(providers, id)
  const keep = id === auxProvider && models.includes(auxModelName) ? auxModelName : ''
  const model = keep || entry.model || models[0] || ''
  return model ? id + '|' + model : ''
}

/** 「第235章 标题」→ 235；取不到返回 0。 */
function chapterNoOf(title) {
  const m = /第\s*0*(\d+)\s*章/.exec(title || '')
  return m ? Number(m[1]) : 0
}

function analysisFor(rows, chapter, path) {
  if (!chapter) return rows.at(-1) || null
  const matches = rows.filter(row => Number(row.chapter) === chapter)
  return matches.find(row => row.path === path) || matches.find(row => !row.path) || null
}

/** 章节摘要按 100 章一段，返回 [[段名, 条目], …]。 */
function chunkChapters(entries) {
  const buckets = new Map()
  for (const entry of entries) {
    const n = chapterNoOf(entry.title)
    const start = n ? Math.floor((n - 1) / 100) * 100 + 1 : 0
    if (!buckets.has(start)) buckets.set(start, [])
    buckets.get(start).push(entry)
  }
  return [...buckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([start, rows]) => [start ? `第 ${start}–${start + 99} 章` : '未编号', rows])
}

const fileOrder = new Intl.Collator('zh-Hans-CN', { numeric: true })
const groupOrder = ['大纲', '正文', '设定', '追踪', '素材', '参考']

function groupFiles(files) {
  const groups = new Map()
  for (const file of files) {
    const dir = dirname(file.display || file.path) || '.'
    if (!groups.has(dir)) groups.set(dir, [])
    groups.get(dir).push(file)
  }
  const rank = dir => {
    const index = groupOrder.indexOf(dir.split('/')[0])
    return index < 0 ? groupOrder.length : index
  }
  return [...groups.entries()].sort(([a], [b]) => rank(a) - rank(b) || fileOrder.compare(a, b))
    .map(([dir, list]) => [dir, list.sort((a, b) => fileOrder.compare(a.path, b.path))])
}

function humanSize(bytes) {
  const kb = Math.max(1, Math.round((Number(bytes) || 0) / 1024))
  return kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'
}

function chapterNav(files, selected) {
  const chapters = files
    .filter(file => /^正文\/.*\.md$/i.test(file.display || file.path) && !/\.草稿-\d+\.md$/i.test(file.path))
    .sort((a, b) => fileOrder.compare(a.path, b.path))
  const index = chapters.findIndex(file => file.path === selected)
  if (index < 0) return { index: undefined, total: chapters.length }
  return {
    index,
    total: chapters.length,
    prev: chapters[index - 1]?.path,
    next: chapters[index + 1]?.path
  }
}

/* ── upstream markdown preview (markdown-preview.tsx), reduced ─────────────── */

// Safety: every text node is escaped BEFORE any tag is added, so the HTML this
// produces can only contain the tags below — no author HTML reaches the DOM.
// The result is rendered with dangerouslySetInnerHTML for that reason only.
function countHan(text) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0x4e00 && code <= 0x9fff) n++
  }
  return n
}

function findMatches(text, query) {
  if (!text || !query) return []
  const hay = text.toLowerCase()
  const needle = query.toLowerCase()
  const hits = []
  let from = 0
  while (from <= hay.length - needle.length) {
    const idx = hay.indexOf(needle, from)
    if (idx < 0) break
    hits.push({ start: idx, end: idx + needle.length })
    from = idx + needle.length
  }
  return hits
}

function replaceMatch(text, match, replacement) {
  if (!match) return { content: text, nextCursor: 0 }
  const rep = String(replacement ?? '')
  return {
    content: text.slice(0, match.start) + rep + text.slice(match.end),
    nextCursor: match.start + rep.length
  }
}

function replaceAllMatches(text, query, replacement) {
  const hits = findMatches(text, query)
  if (!hits.length) return { content: text, count: 0 }
  const rep = String(replacement ?? '')
  let out = ''
  let cursor = 0
  for (const hit of hits) {
    out += text.slice(cursor, hit.start) + rep
    cursor = hit.end
  }
  out += text.slice(cursor)
  return { content: out, count: hits.length }
}


function inkIcon(name, size = 15) {
  const paths = {
    pen: 'M12 19l7-7 3-10-10 3-7 7 7 7z M2 22l9-9 M13 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4Z M4 15l5 5',
    book: 'M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1v14',
    files: 'M3 4h18v16H3z M9 4v16 M5.5 8h1 M5.5 12h1',
    chat: 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M7 9h10 M7 13h6',
    add: 'M5 12h14 M12 5v14',
    refresh: 'M20 5v6h-6 M20 11a8 8 0 1 0-2 7',
    trash: 'M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7'
  }
  return jsx('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
    'aria-hidden': true, children: jsx('path', { d: paths[name] }) })
}

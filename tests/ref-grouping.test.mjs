// 素材库分组的纯逻辑校验：镜像 desktop/plugin.js 的 chapterNoOf / chunkChapters。
// 跑法：node tests/ref-grouping.test.mjs
function chapterNoOf(title) {
  const m = /第0*(\d+)章/.exec(title || '')
  return m ? Number(m[1]) : 0
}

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

const cases = []
const eq = (name, got, want) => cases.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got, want })

eq('取章号', chapterNoOf('第235章 标题示例'), 235)
eq('补零也能取', chapterNoOf('第007章 开端'), 7)
eq('非章节返回 0', chapterNoOf('全书概要'), 0)
eq('空值返回 0', chapterNoOf(''), 0)

const mk = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ title: `第${String(from + i).padStart(3, '0')}章 x` }))
const chunks = chunkChapters(mk(1, 250))
eq('250 章分 3 段', chunks.map(c => c[0]), ['第 1–100 章', '第 101–200 章', '第 201–300 章'])
eq('分段数量', chunks.map(c => c[1].length), [100, 100, 50])
eq('每段章号连续', chunks[1][1].map(e => chapterNoOf(e.title)).slice(0, 3), [101, 102, 103])

const mixed = chunkChapters([{ title: '第300章 a' }, { title: '第001章 b' }, { title: '未编号的素材' }])
eq('乱序输入按段排序，未编号单独成段', mixed.map(c => c[0]), ['未编号', '第 1–100 章', '第 201–300 章'])

const failed = cases.filter(c => !c.ok)
for (const c of cases) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.ok ? '' : `  got=${JSON.stringify(c.got)} want=${JSON.stringify(c.want)}`}`)
console.log(`\n${cases.length - failed.length}/${cases.length} passed`)
process.exit(failed.length ? 1 : 0)

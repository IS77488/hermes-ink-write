// 辅助模型两级下拉的纯逻辑校验。
// 镜像 desktop/plugin.js 中 auxProvider / auxModelChoices / pickAuxProvider 三段
// （useMemo/useCallback 只做依赖缓存，逻辑本身是纯函数，这里原样复现）。
// 跑法：node tests/aux-model-picker.test.mjs

function derive(raw) {
  const cut = raw.indexOf('|')
  return cut < 0 ? [raw, ''] : [raw.slice(0, cut), raw.slice(cut + 1)]
}

function choices(auxModels, auxProvider) {
  const entry = auxModels.find(item => item.id === auxProvider)
  if (!entry) return []
  const listed = Array.isArray(entry.models) ? entry.models : []
  if (entry.model && !listed.includes(entry.model)) return [entry.model, ...listed]
  return listed.length ? listed : (entry.model ? [entry.model] : [])
}

function pickProvider(auxModels, { auxProvider, auxModelName }, id) {
  if (!id) return ''
  const entry = auxModels.find(item => item.id === id)
  const listed = (entry && Array.isArray(entry.models)) ? entry.models : []
  const keep = id === auxProvider && listed.includes(auxModelName) ? auxModelName : ''
  const model = keep || (entry && entry.model) || listed[0] || ''
  return model ? id + '|' + model : ''
}

const NEW = [
  { id: 'sh', label: 'SH', model: 'deepseek-v4.1-flash-1017', models: ['deepseek-v4.1-flash-1017', 'glm-5.3', 'kimi-k3.1-pro'] },
  { id: 'wb', label: 'WorkBuddy', model: 'deepseek-v4.1-flash', models: ['deepseek-v4.1-flash', 'gpt-6-astra', 'hy3'] },
  { id: 'localwriter', label: 'Local Writer', model: 'gemini-3-pro-4b', models: ['gemini-3-pro-4b'] },
]
// 旧后端（没有 models 字段）：前端必须降级成单模型，不能空下拉
const OLD = [
  { id: 'sh', label: 'SH', model: 'deepseek-v4.1-flash-1017' },
  { id: 'wb', label: 'WorkBuddy', model: 'deepseek-v4.1-flash' },
]

const cases = []
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  cases.push({ name, ok, got, want })
}

// 默认（走网关）
eq('空值 -> provider 空、无模型行', derive(''), ['', ''])
eq('空值时没有可选模型', choices(NEW, ''), [])
eq('选「默认」写空串', pickProvider(NEW, { auxProvider: 'wb', auxModelName: 'gpt-6-astra' }, ''), '')

// 新格式：两级
eq('wb 的模型清单原样给出', choices(NEW, 'wb'), ['deepseek-v4.1-flash', 'gpt-6-astra', 'hy3'])
eq('chosen 值拆成 provider + model', derive('wb|gpt-6-astra'), ['wb', 'gpt-6-astra'])
eq('换到 sh 落到它的默认模型', pickProvider(NEW, { auxProvider: '', auxModelName: '' }, 'sh'), 'sh|deepseek-v4.1-flash-1017')
eq('同 provider 内切模型保留 provider', pickProvider(NEW, { auxProvider: 'wb', auxModelName: 'hy3' }, 'wb'), 'wb|hy3')
eq('旧值里的模型不在清单里时回落默认', pickProvider(NEW, { auxProvider: 'wb', auxModelName: 'gone-model' }, 'wb'), 'wb|deepseek-v4.1-flash')
eq('单模型 provider 也能选', pickProvider(NEW, { auxProvider: '', auxModelName: '' }, 'localwriter'), 'localwriter|gemini-3-pro-4b')

// 旧后端（无 models 字段）：降级为默认模型，不空
eq('旧后端：模型清单只有默认', choices(OLD, 'wb'), ['deepseek-v4.1-flash'])
eq('旧后端：选 provider 仍能存下', pickProvider(OLD, { auxProvider: '', auxModelName: '' }, 'wb'), 'wb|deepseek-v4.1-flash')

// 默认模型缺失时退回清单第一个
eq('默认模型为空的 provider', pickProvider([{ id: 'x', label: 'X', model: '', models: ['m1', 'm2'] }], { auxProvider: '', auxModelName: '' }, 'x'), 'x|m1')

const failed = cases.filter(c => !c.ok)
for (const c of cases) console.log(`${c.ok ? 'PASS' : 'FAIL'} ${c.name}${c.ok ? '' : `  got=${JSON.stringify(c.got)} want=${JSON.stringify(c.want)}`}`)
console.log(`\n${cases.length - failed.length}/${cases.length} passed`)
process.exit(failed.length ? 1 : 0)

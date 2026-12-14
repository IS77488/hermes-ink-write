# CHANGELOG

## 0.9.4 — 2026-12-14

### 新：可选扩展——写作台接 Whiteboard（双向）
- **白板 → 写作**：工具栏「更多」新增「白板」面板，列出本书的板子（`N 段 · M 条` + 每段前几条便签），
  可一键跳到白板页；用写作台对话写作时，匹配板子的便签会注入 system prompt（上限 1400 字），
  板上改了设定/关系，下一轮就生效。
- **写作 → 白板**：写完一章（`正文/` 保存，或 agent 走 `ink_workspace write`）自动往该板最后一个分区
  追加一条「已写 第N章 · M 字」。走白板页面的 inbox（`kind=edit`），几秒应用，不需要点接受。
- 全程可选：没装白板时按钮不渲染、回写静默跳过，写作台其余功能不受影响。代码集中在 3 处，便于摘除。
- 上游项目与使用前提（装插件、打开 *Chats can read my boards*、板名带书名）见 README「可选扩展：接 Whiteboard」。

### 改：AGENTS.md 不再出现在文件树和素材库
- `AGENTS.md` 是插件写给 agent 的说明书，之前会出现在素材库（走 `/reference/list`，该接口没做过滤）
  和书籍根目录里。
- 现在服务端按文件名过滤（`INTERNAL_FILES`），前端渲染时再剪一次，双保险。


## 0.9.3 — 2026-12-13

### 改：素材分组更合理、排序按数值、条目竖排
- 「卷摘要」成为独立分组（以前会连同其他非白名单文件一起掉进「其他」）。
- 排序按里面的编号比：「第一卷 → 第二卷 → … → 第 N 卷」、「第9章 → 第10章 → 第100章」，
  不再按字符串排成 一、七、三、九 这种乱序。
- 素材条目改为整行竖排（以前是 inline-block，同一组的条目会横向挤在一起，密得没法点）。

### 改：素材「附加到对话」只插引用，不灌全文
- 以前点「附加到对话」会把整篇素材正文粘进输入框（一条章节摘要几百字，对话框直接满）。
  现在只插一行引用：`【参考素材】书名/路径`，外加一句让 agent 自己去取的说明。
- agent 侧用 `ink_workspace action=read workspace="reference" path="书名/路径"` 读原文
  （`_base("reference")` 已映射到 `<工作区>/_reference/`），不占输入框、也不白烧 token。
- 附加后自动取消素材选中，避免重复插入。

### 改：素材库按类型分组、按百章折叠、可筛选
- 以前一本书的所有条目平铺成一列（几百章就是一长串）。现在按 `章节摘要 / 卷摘要 / 全书概要 /
  角色档案 / 世界观 / 金手指` 分组，章节摘要再按每 100 章一段折叠，默认只展开第一段。
- 书本标题下加筛选框：输入章号（`235`）或标题里的任意字即时过滤，计数显示「命中/总数」。
- 新增 `tests/ref-grouping.test.mjs`（章号解析 + 分段）。

### 新：写作台会话可以指定建在哪个智能体名下
- 右栏「对话」右侧新增「智能体」下拉：列出 `/api/profiles` 里的 profile（优先显示 display_name）。
  默认「跟随当前智能体」，选中某个 profile 就固定用它；选择只记在本机 `localStorage`。
- 会话绑定按「profile|主体」分开存，换智能体不会复用别人的会话。

### 修：素材库的「拆解原文」点了没反应
- 素材库是全局的，原来却借用「当前这本书」的会话：没选书时 `sessionId` 为空，`send()` 直接静默
  `return`，所以按钮点下去毫无反应。现在素材库有自己那条会话（标题「写作台·素材库」，绑定 key
  `@reference`），切换「项目 / 素材库」就切换会话，不依附任何一本书。
- `send()` 在没有会话时不再静默丢弃，会在对话栏写一行说明。
- 「拆解原文」不再因为「原文路径」为空而变灰点不动：点了会提示先选一个 txt / md 或直接填路径。

## 0.9.2 — 2026-12-13

### 新：辅助模型能选到具体模型
- 「审校 / 节奏 / 文风 / 卷摘要」面板底部的「辅助模型」拆成两级：先选 provider，再选它下面
  声明的模型（`config.yaml` 的 `providers.<id>.models`；缩进子块和 inline `{}` 都认），
  `localwriter` 这类没写清单的退回它的默认模型。值仍是 `provider|model`，直连路径不变。
- `GET /aux-models` 现在也下发 `models`（默认模型排第一），仍然不下发 `base_url` 和 key。
- 后端还是旧版（没有 `models` 字段）时前端自动降级成单模型下拉，不会出现空下拉。
- 新增 `tests/aux-model-picker.test.mjs`（12 项）与
  `tests/test_plugin.py::test_aux_models_returns_each_providers_model_list`。

### 命名收尾：代码里只剩 ink
- CSS 类前缀统一成 `.ink-*`（`desktop/plugin.js` 内联样式 + `desktop/workbench.css` 同步改），
  CSS 变量统一成 `--ink-*`；状态层模块改名 `ink_state.py`。
- `dashboard/manifest.json` 的 `name` 改成 `ink`，API 命名空间变成 `/api/plugins/ink/*`
  （前端 `api()` 带一次兜底：网关还没重启时自动落到旧命名空间）。
- 技能包目录改成 `skills/ink/`，`PACKS` 只认 `ink`；技能名仍是 `ink:story` 等。
- 文档、`AGENTS.md` 模板、LICENSE 里的旧项目名一并清掉（只保留上游仓库 URL 作署名），
  已有工作区里的 `AGENTS.md` 标题同步改成「Ink 写作工作区」。

### 修：素材库的「选择原文」看不到路径、也去不了别的盘
- 文件树规则 `.ink-tree nav button{width:100%}` 把素材库表单里的按钮也撑满了：
  `↑ 上级` 占满整行、路径文字被挤成 0 宽（一个字一行，整块看起来是空白），`拆解原文` 被拉成整行。
  现在文件树规则只作用于 `.ink-project-nav`。
- 选文件改成独立弹窗（标题栏 / 路径栏 / 文件列表 / 取消·打开，遮罩压暗背景）：
  单击选中、双击直接打开、Enter 确认、Esc 或点遮罩关闭；文件大小超过 1MB 显示 MB。
- `GET /browse` 不再锁在主目录里：返回 `places`（桌面/文档/下载/素材库/主目录 + 各盘符），
  路径栏可以直接输入 `D:\小说` 回车跳转；读不到的路径退回「文档」。


## 0.9.1 — 2026-12-13

### 修：文件树的删除按钮把树挤坏
- 0.9.0 把每个文件行改成「div 包两个 button」，但 `.ink-tree nav button` 自带
  `width:100%`，内层按钮撑满整行，`×` 被挤出可视区，整列看起来像卡死。
- 改为不动文件树：删除当前文件的入口挪到编辑器工具栏（`删除` 按钮，仅在有打开文件时出现）。
  删整本书仍用书名行的 🗑。


## 0.9.0 — 2026-12-13

### 手动删除（不必再让 Agent 删）
- 新增 `POST /api/plugins/ink/delete`：`{ws, path}` 删单个文件（连同 `.versions/` 里的历史版本）；
  `{ws, book}` 递归删整本书目录。两者都走 `_safe()`，越界返回 400。
- 面板：书名行新增 🗑（删整本书），文件行悬停出现 ×（删单个文件），均有二次确认。
- 删除整本书时同时清掉该书在 `localStorage` 里的会话绑定，避免下次选中时 resume 到空目录。


## 0.8.0 — 2026-12-12

### 首次公开发布
- 仓库 `hermes-ink-write`，MIT。历史整理为按目录拆分的 10 个提交。
- **英文版 README**（`README.en.md`），中英顶部互相切换。
- 补齐仓库结构：`SECURITY.md`（私密漏洞通道 + 设计边界）、
  Issue 模板（bug / 功能建议 / config.yml）、`PULL_REQUEST_TEMPLATE.md`。


## 0.8.0 — 2026-12-12

### 收敛为「只做小说」
- 三个非小说技能包移到 `skills/_reserved/`：不再注册（`PACKS` 只认 `ink`）、无命令、无界面，
  但原样保留，作为后面三个工作区的预留材料。注册技能 33 → 14。
- `PACKS` 只留 `ink`；`WORKSPACES` 收敛为 `("novel", "reference")`（`__init__.py` 与 `plugin_api.py`）。
- 命令只留 `/story`（移除 `/drama` `/game` `/recap`）。
- README 增加「扩展：另外三个工作区」，写明预留位置与接入要改的四处，欢迎 PR。

### 修 AGENTS.md 重复追加
- 模板标记改成 `ink:agents v2` 后，代码里仍查旧标记，导致每轮都判定「没有约定」
  而重复追加整段。两处常量已对齐，示例书里多出来的一份已删除。

### 文档
- README 顶部明确「只有小说是实现的」，短剧 / 互动游戏 / 视频解说单列「预留窗口」一节，
  写明未实现、接入要改的四处、欢迎 PR；安装命令换成 `hermes-ink-write` 仓库地址。
- `docs/port-architecture.md` 顶部标注实现范围，避免把上游结构误读为本插件现状。
- `docs/port-architecture.md` 按当前实现重写：品牌条 + 三列布局、改 id 的连带影响、
  标记字符串必须与模板一致、辅助模型为何要直连。
- README 补「安全边界」表（监听范围、文件范围、钩子做什么、key 在哪读），锁定上游提交 `b920a75afe`。


## 0.7.0 — 2026-12-12

### 插件 id 改为 `ink`
- 插件目录 `plugins/ink`，`plugin.yaml` 的 `name: ink`。
- 面板 id `ink`；API 命名空间 `/api/plugins/ink/*`。
- 工具名 `ink_workspace`；模板与四本书的 `AGENTS.md` 已同步。
- 技能命名空间 `ink:<name>`（注册代码不变，前缀由插件名派生）。
- 数据目录 `Documents/ink-workspaces`、`localStorage` 的 `ink.*` 键（书目绑定、模型偏好、面板宽度）。
- `userPlacedPanes` 用 `ink:ink`，`pluginDecisions` 补 `ink:true`。


## 0.6.2 — 2026-12-12

- 更名 **Ink**（原名墨案）。侧栏入口、面板标题、品牌条、插件描述同步；
  插件 id 定为 `ink`，工作区与会话绑定一并迁移。
- 顶栏品牌条：徽记 + 「Ink」+ 副标题「长篇小说工作台」+ 右侧「书名 · 当前章 · 字数」。


## 0.6.0 — 2026-12-12

### 只保留小说写作
- 去掉贯穿顶栏的四个工作台切换（小说/短剧/互动游戏/视频解说），写作台固定为小说工作区。
- 三列上移到第一行；`drama/game/recap` 的界面代码保留但不再可达（后续要删可整块移除）。

### 辅助模型（审校 / 节奏 / 文风 / 卷摘要）
- 新增 `GET /aux-models`：列出 config.yaml 里**可直连**的 provider（有 base_url 且 key 能从
  `api_key`/`key_env`/`.env` 解析到）。
- 面板顶部新增「辅助模型」下拉，选择存 `localStorage['ink.audit.model']`，四项共用。
- 调用链：`provider|model` → `_direct_chat()` 直连 provider 的 `/chat/completions`；失败或未选
  → 回退网关默认模型。实测 wb / sh / qy 三个 provider 直连可用。
- 为什么要直连：网关的 `/v1/chat/completions` **不认请求里的 model**（实测传 anthropic、nous|…、
  deepseek-…-sg 都被记成默认模型），所以只能绕开它。


## 0.5.2 — 2026-12-12

### 修（审计发现）
- **老书的 AGENTS.md 永远不升级**：`_ensure_book_agents` 只在文件不存在时写入，0.3.0 之前建的书拿不到
  track/summary 约定 → 状态层对它们等于没开。现在模板带 `<!-- ink:agents v2 -->` 标记，
  缺标记就**追加**一段约定，不覆盖用户原文；已为现有 4 本书补齐。
- 模板的「动笔前必读」漏了 `追踪/文风.md` 和 `追踪/灵感.md`（功能做了但 agent 不会读）。
- `AGENTS.md` 之前被藏出文件树，用户没法改约定；改为只隐藏 `追踪/*.json`。
- 审校/节奏面板原来固定显示"最后一章"，改成优先显示当前打开的那章。
- 工具侧 `action="list"` 也过滤内部 JSON，和界面保持一致。

### 文档
- `docs/port-architecture.md` 增加「十一、状态层」，写清 JSON/投影分工、四表状态机、四条节奏规则、
  AGENTS 标记迁移，以及两个明确不做的项（原子提交、语义检索）。


## 0.5.1 — 2026-12-12

### 工具栏可自定义
- 8 个工具（上下文 / 历史 / 审校 / 节奏 / 成本 / 卷摘要 / 灵感 / 文风）由 `TOOL_ITEMS` 目录驱动。
- 「更多 → 自定义…」列出全部工具，点「主栏 / 更多」即可在两种位置之间移动，立即生效。
- 选择存 `localStorage['ink.tools.pinned']`，默认前四个在主栏。

### 修复
- 面板标题曾用三元表达式兜底，导致成本/卷摘要/灵感/文风都显示「节奏体检」；改为 `PANEL_TITLES` 查表。


## 0.5.0 — 2026-12-12

### 成本统计（读 Hermes 自己的账）
- `GET /usage?session=`：按模型汇总调用次数、输入/输出/缓存 token 与估算成本。
- 「更多 → 成本」显示合计与分模型明细（数据来自 state.db 的 session_model_usage，不额外记账）。

### 卷级摘要
- `POST /volume`：把接下来 10 章的摘要压成一份卷摘要（`追踪/卷摘要.json`），
  自动插到 `前情提要.md` 顶部，解决「50 章后第 1 章永久离开上下文」。
- `GET /volume` 读已有卷；「更多 → 卷摘要」可一键生成。

### 灵感库
- `追踪/灵感.json` + `追踪/灵感.md`；工具新增 `action="idea"`（add / used / dropped）。
- 注入按三级降级：本章指定 → 未安排的高优先级 → 其余未用的，最多 8 条。
- 「更多 → 灵感」可记一条、标记已用/弃用。

### 文风指纹
- `POST /style`：从最近 12 章取样（每章头尾各半，避免只看开头），提炼
  `summary` / `fingerprint[]` / `character_voices{}` 存 `追踪/文风.json`。
- `追踪/文风.md` 作为 protected 上下文注入（不会被压缩）。
- 「更多 → 文风」一键提取或重新提取。

### 修复
- `_read_json` 曾按空模板过滤键，导致 `文风.json` 读回来只剩 version（投影永远显示"还没提取"）。


## 0.4.0 — 2026-12-12

### 版本历史（补齐归档的使用入口）
- `GET /versions`：列某个文件的历史版本（时间、字数）。
- `GET /version-diff`：当前版本 vs 历史版本的行级 unified diff（+N/−M）。
- `POST /restore`：回滚到某版本，回滚前先把当前版再归档一次（可反悔）。
- 编辑器新增「历史」按钮：列版本 → 看差异 → 一键恢复。

### 审校（observations，不判通过失败）
- `POST /review`：正文 + 连续性账本 + 本章细纲 + 前情提要 → 一次模型调用，
  产出 `observations[]`（continuity/outline/pacing/style/character + 证据原句）、
  `deviation`（degree / missing_beats / added_content）与总评，存 `追踪/审校.json`。
- `GET /review`：读已存结果（不重新调模型）。

### 节奏体检
- `POST /pacing`：张力/情绪/信息密度 1–10、pace、mood、钩子 → 存 `追踪/节奏.json`。
- 四条纯规则检测：平淡谷（连续 3 章张力<4）、高潮过载（连续 2 章≥9）、
  情绪单调（连续 4 章同 mood）、钩子缺失（连续 3 章无钩子）。
- 编辑器新增「审校」「节奏」按钮，结果按严重度着色（high 红 / medium 黄 / low 灰）。


## 0.3.0 — 2026-12-12

### 状态层（借鉴 inkos / novel-ai-agent）
- 新增 `ink_state.py`：连续性账本 + 章节摘要 + markdown 投影 + token 估算 + 硬约束抽取 + 版本归档。
- 权威 JSON：`追踪/连续性.json`（既定事实 / 未回收伏笔 / 未失去的持有物 / 未兑现的承诺）、`追踪/章节摘要.json`。
- 自动投影：`追踪/连续性.md`、`追踪/前情提要.md`（最近 3 章摘要 + 上一章结尾 600 字）。
- 工具新增两个动作：`ink_workspace action="track"`（记账 / 收尾）与 `action="summary"`（本章摘要）。
- `AGENTS.md` 模板改成「动笔前必读 连续性.md → 前情提要.md → 细纲」，并要求写完一章必须结算。
- 改 `正文/` 文件自动把旧版归档到 `正文/.versions/`（保留 30 个）。

### 上下文可见性
- 新增 `GET /state`、`POST /track`、`POST /summary`、`GET /context`。
- 编辑器新增「上下文」按钮：列出这一章会读到的文件、字数、token 估算与保护层级（🔒 = 受保护），并单独列出设定里的硬约束行。

### 约定
- `设定/*.md` 里以 `⚠` 或 `硬约束` 开头的行会被当作最高优先级约束（约束与描述分离）。

## 0.2.0 — 2026-12-11

### 写作台布局
- 顶栏贯穿整页：小说 / 短剧 / 互动游戏 / 视频解说；三列（文件树 / 编辑器 / 对话）移到第二行。
- 小说下拆两个分区页卡：**项目** / **素材库**。
- 修复编辑器正文区：`body` 曾被挤出 `<main>` 的 children 数组，导致预览区空白、只剩表头。

### 书目
- 书目下拉常显（只有一本时也显示），切书同时切该书的 Hermes 会话与"上次读到的那篇"。
- 「＋」新建书：写 `大纲/总纲.md` 骨架并自动补 `AGENTS.md`。
- 文件树按当前书过滤，标题不再重复书名前缀。

### 素材库（参考小说库）
- `_reference` 路径修正为 `<Documents>/ink-workspaces/_reference`。
- 五类素材识别（章节摘要 / 全书概要 / 角色档案 / 世界观 / 金手指），平铺文件按文件名归类。
- 四个工作台共用同一份素材库；`/reference/list`、`/reference/file`、`/reference/import`。
- 无当前书时「导入项目」落到同名书目录。

### 右栏对话
- 模型下拉：会话级 `/model`，按书记住选择；可搜索筛选（314 个模型，输入即过滤）。
- 技能下拉：33 个插件技能，可搜索，选中填入 `/技能名 `。

### 约定文件
- 每本书目录自动落 `AGENTS.md`（模板 `assets/AGENTS.template.md`），三处幂等：`GET /tree`、`PUT /file`、`ink_workspace` 的 write/list。

### 插件规范
- manifest 升到 v2，`provides_tools: [ink_workspace]`、`provides_hooks: [pre_llm_call, post_tool_call]`，移除无效的 `provides_middleware`。
- REST 改走 SDK `host.rest()`（命名空间由宿主注入），旧桥接仅作兜底。
- 新增 `tests/selftest.py`（无 pytest 依赖，8 项契约检查）与 `tests/test_plugin.py`。

### 已知边界
- `hermes plugins validate` 仍报 catalog rule 8（`window.hermesDesktop` 兜底 + 自家 DOM 查询）：本地插件不进 catalog，保留兜底。
- 插件后端改动需重启网关进程才会挂载新路由。

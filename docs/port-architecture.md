# Ink：从 DSH 移植到 Hermes 的架构

以 [`zenstory-ai/oh-story-dsh`](https://github.com/zenstory-ai/oh-story-dsh)（MIT）为蓝本，把写作工作台做成 Hermes 插件。
本文件记录两边的一一对应关系、为什么这么落，以及实测踩过的坑。

> **实现范围：只有小说工作区。** 上游的短剧 / 互动游戏 / 视频解说三个工作区未实现，
> 对应技能包也未随插件分发；本文出现「四个技能包」是在描述上游结构，不是本插件的现状。
> 接入方式见 README 的「预留窗口」一节。

## 一、原项目是怎么组织的

```
oh-story-dsh/
├── packages/dsh-plugin/          ← 插件本体
│   ├── package.json              dsh.bundle.patch + dsh.client.inject（声明注入点）
│   └── src/
│       ├── index.ts              apply(context)：服务端入口
│       │   ├── context.skills.registerProvider(...)   ×4 技能包
│       │   ├── registerWorkspaceRoute(context, ...)   工作区 HTTP 路由 + workbench.css
│       │   └── registerOhStoryProductionTool(...)     生图 / 生视频 / 配音
│       └── client/index.tsx      157KB React：工作台面板、文件树、Markdown 预览……
└── packages/knowledge/           ← 上游四个技能包（oh-story / short-drama /
                                     novel-to-game / video-recap）；本插件只分发 oh-story
```

要点：**技能 + 工具 + HTTP 路由 + UI 面板** 四件套，UI 不是独立应用，而是挂在宿主会话界面里。

## 二、Hermes 这边怎么落

| DSH 原项目 | Hermes 对应 | 落点 |
| --- | --- | --- |
| `package.json` 的 `dsh` 字段 | `plugin.yaml`（name/version/kind/manifest_version） | `plugins/ink/plugin.yaml` |
| `export function apply(context)` | `def register(ctx)` | `plugins/ink/__init__.py` |
| `context.skills.registerProvider()` ×4 | `ctx.register_skill(name, SKILL.md)` ×33 | `plugins/ink/skills/` |
| `registerWorkspaceRoute()` | `dashboard/plugin_api.py` → `/api/plugins/ink/*` | `plugins/ink/dashboard/` |
| 生产工具 / 角色工具 | `ctx.register_tool("ink_workspace")` | `__init__.py` |
| 斜杠命令 | `ctx.register_command("story"/"drama"/"game"/"recap")` | `__init__.py` |
| `client/index.tsx` 挂 UI slot | `desktop/plugin.js` → `area: 'routes'`（整页） | `plugins/ink/desktop/` |
| — | `SIDEBAR_NAV_AREA` 侧栏入口 + `PALETTE_AREA` 命令面板，都跳同一路由 | 同上 |

## 三、Hermes 插件接口（按官方指南 + 源码核对）

### Python 侧

- 目录：`~/.hermes/plugins/<name>/{plugin.yaml,__init__.py}`，可再带 `schemas.py` / `tools.py`。
- `plugin.yaml`：`name` `version` `description` `provides_tools` `provides_hooks` `requires_env`。
- `register(ctx)` 启动时调用一次，可用：
  - `ctx.register_tool(name, toolset, schema, handler, check_fn=, override=)`
  - `ctx.register_hook("pre_llm_call" / "post_tool_call")`
  - `ctx.register_command(name, handler, help=)`
  - `ctx.register_skill(name, path)` —— 只读技能，解析名 `<plugin>:<name>`
  - `ctx.dispatch_tool(name, args)` —— 以父代理上下文调其它工具
- 工具处理器签名 `handler(args: dict, **kwargs) -> str`，**永远返回 JSON 字符串、永不抛异常**。

### 桌面侧

可注册的 area：

| area | 用途 | 贡献形态 |
| --- | --- | --- |
| `routes` | 整页路由 | `data:{path}` + `render()` |
| `panes` | 可停靠面板 | `id` `title` `data:{placement, dock, width, minWidth, ...}` + `render()` |
| `sidebar.nav` | 左侧导航行 | `data:{codicon, label, path}` |
| `palette` | 命令面板条目 | `data:{id, label, keywords, run}` |
| `statusBar.*`、`titleBar.*`、`chat.empty`、`themes` | 各处插槽 | 见 `sdk/areas.ts` |

运行时限制：

- 只解析三个模块说明符：`@hermes/plugin-sdk`、`react`、`react/jsx-runtime`。
- **不能用 JSX 语法**，要用 `jsx()` / `jsxs()`。
- 样式必须自带，颜色用 `var(--ui-*)` 这类宿主令牌。

## 四、数据流

```
用户 ──工作台面板──▶ /api/plugins/ink/file (PUT) ──▶ <Documents>/ink-workspaces/<ws>/*.md
                                ▲                              │
Agent ──ink_workspace 工具──────┘                              │
                                └──── 面板每 3s 轮询 tree + mtime ◀──┘
                                      （编辑器有未保存草稿时不覆盖）
```

对话走 `/api/plugins/ink/chat`：后端读 `config.yaml` 的 provider 配置，服务端发起请求，
**页面本身不接触任何凭据**。

## 五、踩过的坑（实测）

1. **统一包默认是关的。** `plugins/<name>/desktop/plugin.js` 同步到 `desktop-plugins/<name>/` 时会写
   `.hermes-package.json`，运行时按 `defaultEnabled: false` 处理。面板不出现时先看
   `localStorage['hermes.desktop.pluginDecisions.v2']` 里有没有 `"ink": true`。
2. **渲染进程是 `file://`，相对 `fetch('/api/plugins/...')` 到不了后端。** 统一走 SDK 的
   `host.rest(path, {method, body})`（命名空间由宿主注入）；`window.hermesDesktop.api` 只在老宿主上兜底。
3. **新注册的 pane 不会自动进布局树。** 先 `host.undismissPane(id)` 再 `host.revealPane(id)`；
   `placement: 'right'` 在右侧栏折叠时会 `display:none`，用 `'main'` 更稳。
4. **同一套 UI 别同时注册到 `panes` 和 `routes`。** 否则侧栏进整页时屏幕上并排出现两套工作台。
   本插件只注册 `routes`。
5. **改插件 id 会连带三处状态**：`userPlacedPanes`（键是 `<plugin>:<pane>`）、`pluginDecisions`、
   以及技能命名空间。改名后必须手工迁移，否则侧栏入口直接消失。

## 六、布局（当前形态）

```
第 1 行  40px            品牌条：徽记 + Ink + 副标题 │ 书名 · 当前章 · 字数
第 2 行  minmax(0,1fr)   三列：文件树 │ 编辑器 │ 对话
```

- `.oh-story-host` 的 `grid-template-rows: 40px minmax(0, 1fr)`；三列元素内联 `gridRow: 2`，漏一个就被挤到第一行。
- 文件树列内部再分两个页卡：**项目**（工作区）/ **素材库**（`_reference/` 拆解结果）。
- 面板与宿主导航条重叠时，靠 `--oh-story-top` 变量让位（`margin-top` + `height: calc(100% - …)`），
  不要用 `padding` —— 面板背景会盖住宿主标题区，看起来像一条空白带。

## 七、素材库（参考小说库）

- 落盘：`<Documents>/ink-workspaces/_reference/<书名>/{章节摘要/第NNN章.md, 全书概要.md, 角色档案.md, 世界观.md, 金手指.md}`
- 后端：`/reference/list`（按五类分组）、`/reference/file`、`/reference/import`（复制进工作区成为可检索文件）
- 拆解入口：面板把路径和书名拼成结构化提示，直接发给这本书的会话（`prompt.submit`），
  由 Agent 读原文、写五份素材到 `workspace="reference"`。**不**在后端自己调模型 ——
  `plugin_api` 拿不到网关的 API key，自己发请求只会 401。
- `kind` 判定：目录名优先（`章节摘要/…`），平铺文件按文件名匹配（`全书概要.md` → `全书概要`）。

## 八、每本书自动带 AGENTS.md

书目录 = 会话工作目录，Hermes 从 cwd 读 `AGENTS.md`。所以每本书都该有一份，写明
「长篇续写先 `skill_view` 加载 `ink:story-long-write`」这类默认约定，否则 Agent 只是「看见」
技能索引、不一定去加载。

- 模板：`assets/AGENTS.template.md`（唯一来源）
- 三个自动落盘点，全部幂等（靠 `<!-- ink:agents v2 -->` 标记判断，已有则不动）：
  1. `GET /tree` 列工作区时，给每个顶层书目录补一份
  2. `PUT /file` 写入时，按 `path.split('/')[0]` 找到书目录补一份
  3. Agent 工具 `ink_workspace` 的 `write` / `list`，逻辑同上
- 跳过 `.` / `_` 开头的目录（`_reference` 不写）
- **标记字符串必须与模板一致**：模板里是 `ink:agents v2`、代码里查 `oh-story:agents v2` 时，
  每轮都会认为「没有约定」而重复追加，书里就会出现两份同样的段落。

## 九、状态层：一章写完必须结算

长篇崩掉通常不是模型弱，而是**写完一章没有结算状态**。本插件的做法是
「JSON 是权威、markdown 是投影、agent 只通过工具写」。

| 权威（JSON，内部） | 投影（md，人/agent 读） | 谁写 |
| --- | --- | --- |
| `追踪/连续性.json` | `追踪/连续性.md` | 工具 `action="track"` |
| `追踪/章节摘要.json` | `追踪/前情提要.md`（卷摘要 + 近 3 章 + 上章尾 600 字） | 工具 `action="summary"` |
| `追踪/审校.json` | `追踪/审校.md` | `POST /review` |
| `追踪/节奏.json` | `追踪/节奏.md`（表格 + 张力曲线 + 四规则告警） | `POST /pacing` |
| `追踪/灵感.json` | `追踪/灵感.md` | 工具 `action="idea"` |
| `追踪/文风.json` | `追踪/文风.md` | `POST /style` |
| `追踪/卷摘要.json` | 并入 `前情提要.md` 顶部 | `POST /volume` |

JSON 一律不出现在文件树里（`INTERNAL_FILES` 过滤）；`AGENTS.md` 保留可见，用户可改约定。

约定：

- 连续性四张表：`facts`（既定事实，不能违反）、`foreshadows`（planted→resolved/dropped）、
  `possessions`（held→lost）、`promises`（open→fulfilled/broken）。
- 审校只产出 `observations[]`（带正文证据原句）+ `deviation`，**不给通过/失败**，改稿由人决定。
- 节奏四条纯规则：连续 3 章张力 < 4（平淡谷）、连续 2 章 ≥ 9（高潮过载）、
  连续 4 章同 mood（情绪单调）、连续 3 章无钩子（钩子缺失）。
- 文风取样**每章取头尾各半**，避免只看到开头。
- 改 `正文/` 自动归档旧版到 `正文/.versions/`（保留 30 个），`GET /versions` + `/version-diff` + `POST /restore` 提供入口。
- JSON 只追加与状态流转，**不整体覆写**：防止用户在编辑器里同时改 md 时被静默覆盖。

## 十、已知限制

- **辅助模型必须直连 provider。** 网关的 `/v1/chat/completions` 不认请求里的 `model`
  （实测传什么都被记成默认模型），所以「辅助模型」走 `provider|model` 语法直连；
  直连失败时回退网关默认，不让审校整体挂掉。
- 依赖宿主内部 API（`window.hermesDesktop` 兜底、DOM 查询），Hermes 升级后可能需要跟着改。
- 未做原子文件集提交（正文 + JSON + 投影一次落盘）：桌面端单用户，崩溃窗口极小。
- 未做语义检索（需要 embedding 服务）；现有 `action="search"` 正则全库检索够用。

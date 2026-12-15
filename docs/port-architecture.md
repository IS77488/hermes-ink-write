# Ink：从 DSH 移植到 Hermes 的架构

以 [上游项目](https://github.com/zenstory-ai/oh-story-dsh)（MIT）为蓝本，把写作工作台做成 Hermes 插件。
本文件记录两边的一一对应关系、为什么这么落，以及实测踩过的坑。

> **实现范围：只有小说工作区。** 上游的短剧 / 互动游戏 / 视频解说三个工作区未实现，
> 对应技能包在源码的 `skills/_reserved/` 中保留，当前只注册小说包。
> 接入方式见 README 的「预留窗口」一节。

## 一、原项目是怎么组织的

```
upstream/
├── packages/dsh-plugin/          ← 插件本体
│   ├── package.json              dsh.bundle.patch + dsh.client.inject（声明注入点）
│   └── src/
│       ├── index.ts              apply(context)：服务端入口
│       │   ├── context.skills.registerProvider(...)   ×4 技能包
│       │   ├── registerWorkspaceRoute(context, ...)   工作区 HTTP 路由 + workbench.css
│       │   └── registerOhStoryProductionTool(...)     生图 / 生视频 / 配音
│       └── client/index.tsx      157KB React：工作台面板、文件树、Markdown 预览……
└── packages/knowledge/           ← 上游四个技能包（小说 / 短剧 /
                                     互动游戏 / 视频解说）；运行包仅含小说
```

要点：**技能 + 工具 + HTTP 路由 + UI 面板** 四件套，UI 不是独立应用，而是挂在宿主会话界面里。

## 二、Hermes 这边怎么落

| DSH 原项目 | Hermes 对应 | 落点 |
| --- | --- | --- |
| `package.json` 的 `dsh` 字段 | `plugin.yaml`（name/version/kind/manifest_version） | `plugins/ink/plugin.yaml` |
| `export function apply(context)` | `def register(ctx)` | `plugins/ink/__init__.py` |
| `context.skills.registerProvider()` ×4 | `ctx.register_skill(name, SKILL.md)` ×14 | `plugins/ink/skills/ink/` |
| `registerWorkspaceRoute()` | `dashboard/plugin_api.py` → `/api/plugins/ink/*` | `plugins/ink/dashboard/` |
| 生产工具 / 角色工具 | `ctx.register_tool("ink_workspace")` | `__init__.py` |
| 斜杠命令 | `ctx.register_command("story", ...)` | `__init__.py` |
| `client/index.tsx` 挂 UI slot | `desktop/plugin.js` → `area: 'routes'`（整页） | `plugins/ink/desktop/` |
| — | `SIDEBAR_NAV_AREA` 侧栏入口 + `PALETTE_AREA` 命令面板，都跳同一路由 | 同上 |

## 三、Hermes 插件接口（按官方指南 + 源码核对）

### Python 侧

- 目录：`~/.hermes/plugins/<name>/{plugin.yaml,__init__.py}`，可再带 `schemas.py` / `tools.py`。
- `plugin.yaml`：`name` `version` `description` `provides_tools` `provides_hooks` `requires_env`。
- `register(ctx)` 启动时调用一次，可用：
  - `ctx.register_tool(name, toolset, schema, handler, check_fn=, override=)`
  - `ctx.register_hook("pre_llm_call" / "post_tool_call")`
  - `ctx.register_command(name, handler, description=..., args_hint=...)`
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

```text
桌面编辑器 ── host.rest ──▶ dashboard/plugin_api.py ──┐
                                                   ├─▶ ink_files.py ─▶ 本地文件
Hermes ── ink_workspace ──▶ __init__.py ────────────┤
                                                   └─▶ ink_state.py ─▶ 追踪表和投影
```

- `GET /tree` 返回工作区文件树。`POST /book` 独占创建书目录，`POST /chapter` 根据已有章号创建下一章。
- 选择文件后，页面可见时约每 3 秒轮询 `GET /file?if_stamp=...`。内容未变时只返回标记。保存、恢复与删除用 `expected_revision` 校验内容版本，冲突时保留草稿。写入正文时先归档旧字节，再用同目录临时文件替换。
- 对话经 `session.create` 或 `session.resume` 建立，使用 `prompt.submit` 发送，`session.history` 获取历史。`/chat` 为兼容入口。默认书目与固定 profile 的会话分别记录。旧会话的延迟响应不会替换当前对话。
- `pre_llm_call` 从 `ctx.session_cwd()` 判定当前书，`post_tool_call` 在成功修改正文后排入结算提醒。`ink_boards.py` 负责可选白板摘要和进度回写。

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
第 1 行  42px            品牌条：徽记 + Ink + 副标题 │ 书名 · 当前章 · 字数
第 2 行  minmax(0,1fr)   三列：文件树 │ 编辑器 │ 对话
```

- `.ink-host` 的 `grid-template-rows: 42px minmax(0, 1fr)`；三列元素内联 `gridRow: 2`，漏一个就被挤到第一行。
- 文件树列内部再分两个页卡：**项目**（工作区）/ **素材库**（`_reference/` 拆解结果）。
- 两侧栏支持独立收起。宿主容器小于 900px 时，在目录、正文、对话之间切换。
- 仅 `desktop/workbench.css` 是样式源文件。运行 `python scripts/build-css.py` 同步 `plugin.js` 内嵌样式。

## 七、素材库（参考小说库）

- 落盘：`<Documents>/ink-workspaces/_reference/<书名>/{章节摘要/第NNN章.md, 全书概要.md, 角色档案.md, 世界观.md, 金手指.md}`
- `/reference/list` 识别章节摘要、卷摘要、全书概要、角色档案、世界观、金手指与其他条目。`/reference/file` 可读取原文。`/reference/import` 保留来源书名和子目录，已存在的不同内容会返回 409。
- 拆解请求经 `prompt.submit` 发往素材库专用会话，由 Hermes 使用 `workspace="reference"` 写入素材。

- `kind` 判定：目录名优先（`章节摘要/…`），平铺文件按文件名匹配（`全书概要.md` → `全书概要`）。

## 八、每本书自动带 AGENTS.md

书目录 = 会话工作目录，Hermes 从 cwd 读 `AGENTS.md`。所以每本书都该有一份，写明
「长篇续写先 `skill_view` 加载 `ink:story-long-write`」这类默认约定，否则 Agent 只是「看见」
技能索引、不一定去加载。

- 模板：`assets/AGENTS.template.md`（唯一来源）
- `POST /book`、`POST /chapter`、`PUT /file` 与 `ink_workspace write` 实际写入时调用 `ink_files.ensure_agents`。`GET /tree` 与 `list` 仅列目录。
- 新书使用完整模板，旧书只在缺少 `<!-- ink:agents v2 -->` 标记时追加约定。自动写入跳过 `.`、`_` 开头的目录和全局参考库。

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

文件树隐藏七个内部追踪 JSON 和 `AGENTS.md`。六份生成的 Markdown 只读，`追踪/上下文.md` 可由作者编辑。

约定：

- 连续性四张表：`facts`（既定事实，不能违反）、`foreshadows`（planted→resolved/dropped）、
  `possessions`（held→lost）、`promises`（open→fulfilled/broken）。
- 审校只产出 `observations[]`（带正文证据原句）+ `deviation`，**不给通过/失败**，改稿由人决定。
- 节奏四条纯规则：连续 3 章张力 < 4（平淡谷）、连续 2 章 ≥ 9（高潮过载）、
  连续 4 章同 mood（情绪单调）、连续 3 章无钩子（钩子缺失）。
- 文风取样**每章取头尾各半**，避免只看到开头。
- 改 `正文/` 自动归档旧版到 `正文/.versions/`（保留 30 个），`GET /versions` + `/version-diff` + `POST /restore` 提供入口。
- 更新追踪表时通过 `ink_files.writing` 跨进程串行化，读取并合并最新状态，再原子写回有变化的文件。

## 十、已知限制

- 显式选择的 `provider|model` 直接调用该服务，失败时提示重试。只有选择默认模型时才使用网关。分析发生在写锁外，审校与节奏落盘前再次核对所读正文版本。
- 同号章节以路径区分审校和节奏记录。摘要、伏笔与卷范围仍按全书章号组织，建议连续编号。
- 草稿保存在窗口内存，刷新和退出前需要保存。每个文件独立原子替换，多文件批量操作没有统一事务。
- 依赖宿主内部 API（`window.hermesDesktop` 兜底、DOM 查询），Hermes 升级后可能需要跟着改。
- 未做语义检索（需要 embedding 服务）；现有 `action="search"` 正则全库检索够用。

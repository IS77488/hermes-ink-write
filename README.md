# Ink · 长篇小说写作台

**简体中文** · [English](README.en.md)

给 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 桌面端用的**长篇小说**写作插件：文件树 + Markdown 编辑器 + 直接对话 Hermes，把「写完一章之后的状态结算」做成可追溯的账本，而不是靠上下文记忆。

仓库：`hermes-ink-write`　·　插件 id：`ink`　·　许可：MIT

> **实际实现的范围：只有长篇小说。**
> 上游项目的四个工作区里，本插件只做完了小说这一个；短剧、互动游戏、视频解说
> 三个工作区**没有实现**，只在代码与文档里留了接入位置（见[预留窗口](#预留窗口另外三个工作区)）。
> 它们不是「待优化」，是「还没做」——对应技能包原样放在 `skills/_reserved/`，未注册、无界面，
> 欢迎自行拓展或提交 PR。

![工作台：品牌条 · 文件树 · 编辑器 · 右侧对话栏](assets/screenshot-workbench.png)

脱胎于 [上游项目](https://github.com/zenstory-ai/oh-story-dsh)（MIT，技能包取自 `b920a75afe`），沿用其小说工作台的布局与技能包，现已发展为独立项目：在连续性账本、审校、节奏、文风、卷摘要、版本历史与成本统计之外，另有大量扩充。

## 已实现（小说）

| 功能 | 说明 |
|---|---|
| 文件树 | 按 `大纲 / 正文 / 设定 / 追踪 / 素材` 组织；`AGENTS.md` 与 `追踪/*.json` 自动隐藏（人读 `.md` 投影） |
| 编辑器 | 预览 / 源码双栏，字数统计，保存时自动归档旧版到 `正文/.versions/` |
| 版本历史 | 列版本、行级 diff、一键恢复（恢复前先把当前版再归档一次） |
| 连续性账本 | 伏笔 / 持有物 / 承诺 / 事实四表，状态机流转（`planted→resolved`、`held→lost`、`open→fulfilled`） |
| 审校 | 正文 + 账本 + 本章细纲 + 前情提要 → 一次模型调用产出 observations（含原句证据）与细纲偏差；按连续性/人物/文风/节奏分组，只记问题不判通过 |
| 节奏 | 七维打分（张力 / 情绪 / 信息密度 / 速度 / 基调 / 钩子），四条纯规则告警（平淡谷、高潮过载、情绪单调、钩子缺失） |
| 文风 | 抽取文风指纹与角色语气样本，供后续章节对齐 |
| 卷摘要 | 基于章节摘要生成卷级前情提要，插到 `前情提要.md` 顶部 |
| 灵感库 | 点子池，可标记已用 / 弃用 / 落到第几章 |
| 成本 | 按会话读 `state.db`，统计调用次数与 token |
| 辅助模型 | 审校 / 节奏 / 文风 / 卷摘要可单独选 provider 与模型（直连 provider，绕开网关） |
| 删除 | 书名旁的 🗑 删整本书（连同目录）；打开某个文件后，编辑器工具栏出现「删除」删这个文件（含历史版本）。都有二次确认 |
| 每本书独立会话 | 首次选中该书时创建，标题 `写作台·<书名>`，切书即切上下文 |

## 安装

```bash
git clone https://github.com/IS77488/hermes-ink-write.git "$HOME/.hermes/plugins/ink"
# Windows: %LOCALAPPDATA%\hermes\plugins\ink

hermes plugins enable ink
hermes gateway run --replace        # 改过路由必须重启网关才会挂载
```

桌面端侧栏出现「写作台」。要求 Hermes ≥ 0.23.6。

## 数据

写作工作区默认落在 `~/Documents/ink-workspaces/`，每本书一个目录：

```
ink-workspaces/novel/我的书/
├── AGENTS.md          写作约定（自动生成，可改）
├── 大纲/ 正文/ 设定/ 素材/
└── 追踪/
    ├── 连续性.json     四表账本（权威，只追加）
    ├── 章节摘要.json
    ├── 审校.json  节奏.json  文风.json  灵感.json  卷摘要.json
    └── *.md            上面这些的 Markdown 投影（给人看）
```

原则：**JSON 是权威，MD 是投影**。agent 不手改 JSON，只经 `ink_workspace` 工具的 `track` / `summary` / `idea` 动作写。

## 工具与命令

- 工具 `ink_workspace`：`list` `read` `write` `search` `replace` `track` `summary` `idea`
- 命令 `/story`
- 技能 14 个，命名空间 `ink:*`（`ink:story-long-write`、`ink:story-review`、`ink:story-deslop` …）

## 配置

辅助模型读 `~/.hermes/config.yaml` 的 `providers` 段（`base_url` / `model` / `key_env` / `api_key`）。
API key 只在服务端读取，不下发到页面。未选择辅助模型时回退网关默认模型。

## 安全边界

它做了什么、没做什么：

| 行为 | 说明 |
|---|---|
| 只监听本机 | 面板 API 挂在 Hermes 网关的 `/api/plugins/ink/*`，网关默认只听 `127.0.0.1`，且需登录会话 |
| 文件读写范围 | 工作区固定为 `~/Documents/ink-workspaces/`；`_safe()` 用 `resolve()` + 父目录判断，越界直接 400 |
| 目录浏览 | `/browse`（素材导入用）从 `~/Documents` 起步，`relative_to(home)` 失败就退回起点，出不了用户主目录 |
| 钩子 | 注册 `pre_llm_call` / `post_tool_call`：前者只做工作区上下文注入，后者只在写文件后刷新账本，不修改模型输出、不拦截工具 |
| 模型调用 | 对话与辅助模型都由**服务端**发起；API key 从 `config.yaml` 读取，页面拿不到。辅助模型只连你自己配置的 `base_url` |
| 文稿去向 | 只发给你配置的模型 API，插件本身不上传任何内容 |

## 预留窗口：另外三个工作区

上游有四个工作区，本插件**只实现了小说**。剩下三个留了接入位置，代码里没有删干净也没有藏起来 ——
想接的话按下面四处改，或者直接提 PR。

| 工作区 | 技能包 | 状态 |
|---|---|---|
| 小说 | `skills/ink/`（14 个） | ✅ **已实现并注册** |
| 短剧 | `skills/_reserved/short-drama/`（12 个） | ⬜ 预留：技能包在，未注册、无界面 |
| 互动游戏 | `skills/_reserved/novel-to-game/`（5 个） | ⬜ 预留：技能包在，未注册、无界面 |
| 视频解说 | `skills/_reserved/video-recap/`（2 个） | ⬜ 预留：技能包在，未注册、无界面 |

三个预留包原样放在 `skills/_reserved/`，`_register_skills()` 只遍历 `PACKS`（当前只有 `ink`），
所以它们不会出现在 `ink:*` 技能列表里，也没有对应的命令和界面。

接入一个工作区要改四处：

1. **技能包**：把 `skills/_reserved/<pack>/` 移到 `skills/<pack>/`（或从上游取最新版），
   `_register_skills()` 会自动遍历注册成 `ink:<技能名>`。
2. **`__init__.py`**：`PACKS` 加一行 `<pack>: "<中文名>"`，`WORKSPACES` 加 `<pack>`；
   再 `ctx.register_command("<命令>", _command_handler("<pack>"))`。
3. **`dashboard/plugin_api.py`**：`WORKSPACES` 加 `<pack>`（文件树、读写、导入都按这个枚举走）。
4. **`desktop/plugin.js`**：加工作区页卡。现在品牌条下只有三列，切工作区等于换 `workspace` 参数
   重新拉 `/tree`；`WORKBENCHES` 常量还在，接回来即可。

成本提示：短剧那套自带 dashboard 服务（`scripts/dashboard_server.py`）和无限画布，不是纯 Markdown，
接入成本比另外两个高。

**欢迎补充。** 提 PR 时请只带自己的实现，不要直接把上游文件整包拷进来 —— 见下面许可一节。

## 可选扩展：接 Whiteboard

上游项目：[Adolanium/hermes-whiteboard](https://github.com/Adolanium/hermes-whiteboard)（MIT）——
Hermes Desktop 的白板插件，板子有路线图 / 分栏 / 发散图三种排布。

**这一节写的两个扩展都是可选的**：没装白板时，写作台完全照常工作，只是没有「白板」按钮、不会回写。

### 前提

1. 装 Whiteboard 插件：`hermes plugins install whiteboard`（或在 Hermes Market 里装）。
2. 打开白板页 → 设置 → 打开 **Chats can read my boards**（默认关着，不开这一步写作台读不到板子）。
3. 建板时**把书名写进板名**，例如「某某书 · 人物关系」。写作台按板名是否包含书名来认「这本书的板子」。

### 扩展一：白板 → 写作（参考与查看）

- 写作台工具栏「更多」→「白板」：列出本书的板子，显示「N 段 · M 条」和每段前几条便签，底部「打开白板」跳过去改。
- 用写作台对话写作时，匹配板子的便签会拼成「写作参考（来自白板…）」塞进 system prompt（上限 1400 字）。
  你在板上改的设定、关系、伏笔，下一轮对话就生效。
- 只读：写作台不改板子内容，只读它。

### 扩展二：写作 → 白板（写完自动回写）

- 每写完一章——`正文/第N章.md` 在写作台里保存，或 agent 通过 `ink_workspace write` 落盘——
  自动往这本书的板子**最后一个分区**追加一条进度便签：「已写 第N章 · M 字」。
- 实现方式是直接往白板页面的 inbox 投一条 `kind=edit` 消息，页面几秒内应用，**不需要点接受**。
- 白板没装、或板名不含书名，就静默跳过，不会报错。

### 代码位置（便于单独摘除）

| 位置 | 内容 |
|---|---|
| `dashboard/plugin_api.py` | `_whiteboard_dir / whiteboards / _board_context / board_note`、路由 `GET /boards`、`/chat` 里的注入、`PUT /file` 保存后的回写 |
| `__init__.py` | `_note_board()`，挂在 `post_tool_call` 钩子上（agent 写正文时触发） |
| `desktop/plugin.js` | 「白板」按钮 + 面板分支（搜 `boardsReady`） |

三处都集中在几个函数里，删掉不影响写作台其余功能。

## 许可

MIT，见 [LICENSE](LICENSE)。工作台原始设计与小说技能包来自上游项目（MIT，`b920a75afe`），版权归其作者。

来源与清洁室记录见 [`docs/provenance.md`](docs/provenance.md)。

### 设计参考（未包含其代码）

状态层、审校与节奏的若干设计取向来自两个项目，**只借鉴思路，没有复制代码**：

| 项目 | 许可 | 借鉴了什么 |
|---|---|---|
| [Narcooo/inkos](https://github.com/Narcooo/inkos) | AGPL-3.0 | 每章写完结算状态；审校只产出 observations、不判「通过/失败」；token 估算口径 |
| [redmaplewww/novel-ai-agent](https://github.com/redmaplewww/novel-ai-agent) | 无 LICENSE | 反例参考：它整体覆写多个 JSON 状态文件，本插件改为「只追加 + 状态流转」；「约束与描述分离」的注入集思路 |

inkos 是 AGPL-3.0、novel-ai-agent 未声明许可，两者都不允许直接取用代码。本项目实现为独立编写，仓库内不含其源码。
**不接受来自 AGPL 项目或无许可证项目的代码贡献** —— 需要用到时请先单独讨论许可方案。

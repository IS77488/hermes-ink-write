# Ink · 长篇小说写作台

**简体中文** · [English](README.en.md)

Ink 是 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 桌面端的长篇小说写作插件。左侧管理书目、章节与素材，中间编辑 Markdown，右侧与 Hermes 对话。写完一章后，用连续性账本和摘要记录发生了什么，方便下一章接着写。

**0.9.5-rc.2 本地候选版** · 插件 ID `ink` · MIT · [给 Hermes 的使用说明](docs/hermes-guide.md) · [更新记录](CHANGELOG.md)

### 第一次试写

1. 通过下方安装步骤加载插件。已有离线包时，先在解压后的 `ink` 目录运行 `python -I -B tests/selftest.py`，无需联网。
2. 进入「写作台」，用「＋」新建测试书，填好总纲。点「新建章节」输入标题，自动生成 `正文/第001章.md`。
3. 编辑后用 `Ctrl+S` 或 `⌘S` 保存。切换文件会在窗口内保留草稿，刷新或退出前务必保存所有带圆点的文件。
4. 如果 Hermes 同时改了正文，先比较磁盘稿和草稿。可把草稿另存到 `草稿/`，再决定保留哪份。用「历史」查看差异或恢复旧稿。

> 当前只实现小说工作台。短剧、互动游戏和视频解说位于 `skills/_reserved/`，保留源码，未注册。详见[预留窗口](#预留窗口另外三个工作区)。

![写作台布局示意，截图来自早期版本](assets/screenshot-workbench.png)

原始布局及技能包来自 [上游项目](https://github.com/zenstory-ai/oh-story-dsh)（MIT，提交 `b920a75afe`）。

## 已实现（小说）

| 功能 | 说明 |
|---|---|
| 文件树 | 按目录、章号或标题筛选。目录与对话栏可收起，窄窗口可切换单栏 |
| 编辑器 | 支持新建章节、源码与预览切换、汉字数统计、上下章导航和未保存稿件定位。单文件上限 2 MiB |
| 版本历史 | 改动正文时归档非空旧稿到同目录 `.versions/`，每篇保留 30 份。支持行级差异与恢复 |
| 素材库 | 参考书独立会话，导入时保留来源书名和分类路径。重复导入不会覆盖项目里的修改 |
| 连续性账本 | 伏笔 / 持有物 / 承诺 / 事实四表，状态机流转（`planted→resolved`、`held→lost`、`open→fulfilled`） |
| 审校 | 正文 + 账本 + 本章细纲 + 前情提要 → 一次模型调用产出 observations（含原句证据）与细纲偏差；按连续性/人物/文风/节奏分组，只记问题不判通过 |
| 节奏 | 张力、情绪、信息密度评分，附速度、基调与钩子判断。四条纯规则告警（平淡谷、高潮过载、情绪单调、钩子缺失） |
| 文风 | 抽取文风指纹与角色语气样本，供后续章节对齐 |
| 卷摘要 | 基于章节摘要生成卷级前情提要，插到 `前情提要.md` 顶部 |
| 灵感库 | 点子池，可标记已用 / 弃用 / 落到第几章 |
| 成本 | 按会话读 `state.db`，统计调用次数与 token |
| 辅助模型 | 审校 / 节奏 / 文风 / 卷摘要可单独选 provider 与模型（直连 provider，绕开网关） |
| 删除 | 书名旁的删除按钮会移除整本书。编辑器「更多 → 删除当前文件」会连同历史版本一起删除。两项都需要确认 |
| 每本书独立会话 | 首次选中该书时创建，标题 `写作台·<书名>`，切书即切上下文 |

## 安装

需要 Hermes ≥ 0.23.6。本地候选版按[离线测试说明](docs/hermes-guide.md)加载。下列命令用于从 GitHub 全新安装远端版本，已有安装时先备份插件、保存草稿并安排重启。

```bash
git clone https://github.com/IS77488/hermes-ink-write.git "$HOME/.hermes/plugins/ink"
hermes plugins enable ink
```

Windows 默认位置为 `%LOCALAPPDATA%\hermes\plugins\ink`。按宿主的启动方式重启加载插件的网关或面板服务，再刷新桌面窗口，在侧栏打开「写作台」。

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
    ├── 上下文.md       作者备注（可选，可编辑）
    └── 其他生成的 .md   账本、前情提要、审校、节奏、文风、灵感
```

原则：**JSON 是权威，MD 是投影**。agent 不手改 JSON，只经 `ink_workspace` 工具的 `track` / `summary` / `idea` 动作写。

全局参考库在 `~/Documents/ink-workspaces/_reference/`。列目录不会修改旧书。写入当前书时会补充缺少的 `AGENTS.md` 约定，已有自定义内容会保留。

## 工具与命令

传 `book` 可限定书目。新建文件用 `expected_revision=""`，修改前先 `read`，再传回读取到的 `revision` 作为 `expected_revision`。批量替换默认只预览，指定书目与 `glob="正文/*.md"` 后核对命中范围。历史和自动投影不会被批量替换。

- 工具 `ink_workspace`：`list` `read` `write` `search` `replace` `track` `summary` `idea`
- 命令 `/story`
- 技能 14 个，命名空间 `ink:*`（`ink:story-long-write`、`ink:story-review`、`ink:story-deslop` …）

## 配置

辅助模型读 `~/.hermes/config.yaml` 的 `providers` 段（`base_url` / `model` / `key_env` / `api_key`）。
API key 只在服务端读取，不下发到页面。未选择辅助模型时使用网关默认模型。指定服务失败会提示手动重试，避免向其他服务重复提交。

## 安全边界

| 行为 | 说明 |
|---|---|
| 只监听本机 | 面板 API 挂在 Hermes 网关的 `/api/plugins/ink/*`，网关默认只听 `127.0.0.1`，且需登录会话 |
| 文件读写范围 | 工作区固定为 `~/Documents/ink-workspaces/`；`_safe()` 用 `resolve()` + 父目录判断，越界直接 400 |
| 目录浏览 | 素材选择器默认从文档目录开始，可列出当前账户有权读取的其他目录和盘符中的文件名 |
| 钩子 | 按当前会话目录补充本书上下文。正文写入成功且有变化时提醒核对账本，并可向白板发送进度 |
| 模型调用 | 对话与辅助模型都由**服务端**发起；API key 从 `config.yaml` 读取，页面拿不到。辅助模型只连你自己配置的 `base_url` |
| 文稿去向 | 使用对话、审校、节奏、文风、卷摘要和素材拆解时，相关文本可能发往所配置的模型服务并产生费用 |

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
| `ink_boards.py` | 按当前 profile 读取快照，生成摘要，向最近更新的匹配板发送进度 |
| `dashboard/plugin_api.py` | `GET /boards`、兼容接口 `/chat` 和 `PUT /file` 保存后的回写 |
| `__init__.py` | 写作上下文与智能体写入完成钩子 |
| `desktop/plugin.js` | 「白板」按钮 + 面板分支（搜 `boardsReady`） |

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

# Hermes Agent 部署

`target_cli` 判为 Hermes 时读取本文件。Hermes 的 skill 从**全局技能目录**加载（`$HERMES_HOME/skills/<分类>/<skill>/SKILL.md`，桌面版在 profile 的 `skills/`），没有 Claude/Codex 那种项目级 hooks 与 agents 注入，因此部署算法等同 `generic`，另有三处差异：角色走子代理、工作台是独立本地服务、斜杠命令不存在。

## 部署清单

| Source path | Target path | Owner class | Merge mode | Validation check |
|-------------|-------------|-------------|------------|------------------|
| `skills/{browser-cdp,story*}/` | 全局 `$HERMES_HOME/skills/oh-story/` | 全局安装，story-setup 不管理 | 整包覆盖 | 14 个 `SKILL.md` 存在 |
| `skills/story-setup/references/generic/AGENTS.md.tmpl` | `项目根目录/AGENTS.md` | user+managed | managed block merge | 含通用 story 路由段 |
| `skills/story-setup/references/templates/agents/*.md` | 不落地 | — | — | 子代理按需读取 |

## 算法

1. 核对全局技能：`ls $HERMES_HOME/skills/oh-story | wc -l` 应为 14；缺则提示重新安装技能包，不在项目里补副本。
2. 可选：按 generic 的管理块合并规则写 `项目根目录/AGENTS.md`，让 Hermes 在该项目内优先按 story 路由；作者不要求时跳过。
3. 不写 hooks、不生成 agent 文件。`.story-deployed` 里 `target_cli` 记 `generic`（Hermes 无专属值），`agents_version` 记当前包版本号。
4. 报告里说明：Hermes 没有 `/story` 斜杠命令，靠 skill 描述自动路由，也可直接点名技能。

## 角色（子代理）

Hermes 用 `delegate_task` 派子代理；子代理看不到主会话、也不能向作者提问，因此：

- 把 `references/templates/agents/<role>.md` 全文作为 `context` 的一部分传给子代理；
- `goal` 用 story 主入口规定的三行格式（项目目录 / 查询类型 / 查询参数）；
- 子代理只返回摘要，写文件由主会话执行；
- 子代理不可用或超时时，按主入口的 solo/direct 降级规则，主会话直接用文件检索回答。

## 工作台（独立本地服务，与 DSH 无关）

三套包自带本地工作台，都是回环地址上的独立进程，可直接在 Hermes 里起：

| 工作台 | 启动 | 说明 |
|---|---|---|
| 小说 | `node <oh-story>/story/scripts/dashboard-server.mjs --root <项目根> [--open]` | 默认 `127.0.0.1:43110`，输出「本机地址」后把 URL 回给作者 |
| 短剧 | `python <short-drama>/short-drama/scripts/dashboard_server.py --workspace <项目根> [--open\|--detach\|--status\|--stop]` | 支持 `--detach` 常驻、`--status` 查状态、`--stop` 停 |
| 视频解说 | `python <video-recap>/video-recap/scripts/dashboard.py serve --root <目录>` | 另可 `build` 生成只读 `review.html` |

- 只监听 `127.0.0.1`，不要加 `--allow-network`，不把工作区暴露到局域网。
- 服务是长运行进程：用后台进程启动并保持，停止时终止对应 node/python 进程。
- 互动游戏包没有独立工作台；DSH 插件里的试玩沙箱/创作画布仅存在于 DSH Web，Hermes 里按 skill 文档直接读写 `game-adaptations/<project>/` 文件。

## 差异与降级

- **无 hooks**：大纲守卫、commit 提醒、session/compact 注入等硬拦截，按各 skill 内的软约束执行。
- **无斜杠命令**：`/story-*`、`$story-*` 等写法换成自然语言，或直接点名技能（如「用 story-deslop 把第 3 章去 AI 味」）。
- **更新**：Hermes 不自动更新本地安装的社区技能，需要重装 4 个技能包目录。

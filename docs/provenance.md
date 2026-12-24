# 来源与清洁室记录（Provenance）

这份文件回答一个问题：**仓库里的每一行代码从哪来**。它同时是给未来的维护者、贡献者和
（万一需要的）法务看的证据链。

## 一句话结论

除 `skills/ink/` 与 `skills/_reserved/` 两个技能包原样来自 MIT 的
[上游项目](https://github.com/zenstory-ai/oh-story-dsh)（`b920a75afe`）外，
**本仓库所有代码均为独立编写**，不包含任何 AGPL-3.0 或无许可证项目的源码。

## 逐文件来源

| 路径 | 来源 | 许可 |
|---|---|---|
| `plugin.yaml` `__init__.py` `ink_state.py` | 本仓库编写 | MIT |
| `ink_files.py` `ink_boards.py` | 本仓库编写，统一文件操作与可选白板适配 | MIT |
| `scripts/build-css.py` `scripts/build-desktop.py` `scripts/package-local.py` `requirements-dev.txt` | 本仓库编写，生成桌面插件单文件与内嵌样式、测试包和开发环境 | MIT |
| `docs/hermes-guide.md` | 本仓库编写，离线自检与写作约定 | MIT |
| `dashboard/plugin_api.py` | 本仓库编写 | MIT |
| `desktop/src/**` `desktop/plugin.js` `desktop/workbench.css` | 本仓库编写（布局参考上游设计，未复制代码） | MIT |
| `tests/` | 本仓库编写 | MIT |
| `assets/AGENTS.template.md` `assets/screenshot-workbench.png` | 本仓库编写 / 本机截图 | MIT |
| `skills/ink/**` | 上游项目，原样保留 | MIT（版权归原作者） |
| `skills/_reserved/**` | 上游项目，原样保留、未注册 | MIT（版权归原作者） |
| `docs/port-architecture.md` `docs/provenance.md` `README*` `CONTRIBUTING.md` `SECURITY.md` `CHANGELOG.md` | 本仓库编写 | MIT |

## 只借鉴思路的两个项目

| 项目 | 许可 | 借鉴的概念 | 本仓库的实现位置 |
|---|---|---|---|
| `Narcooo/inkos` | AGPL-3.0 | ① 每章写完结算状态；② 审校只产出 observations、不判通过/失败；③ token 估算口径 | `ink_state.py`（四表 + 状态机）、`dashboard/plugin_api.py` 的 `/review`、`ink_state.py::estimate_tokens` |
| `redmaplewww/novel-ai-agent` | 无 LICENSE | 反例：整体覆写多个 JSON 会吃掉用户改动 → 改为只追加 + 状态流转；「约束与描述分离」的注入集思路 | `ink_state.py` 的追加式写入、`/context` 的注入集组装 |

**概念本身不受著作权保护**，受保护的是具体表达（代码文本）。上表登记的是设计取向，
实现是本仓库独立写的：四表结构、状态机取值、observations 的字段名与分组方式、
节奏四条规则的判定阈值，均为本项目自行设计。

## 证据

1. **仓库内没有任何第三方许可证头**。对 `*.py *.js *.mjs *.ts *.css` 全量检索
   `GNU Affero` / `AGPL` / `SPDX-License-Identifier` / `Copyright`，命中数为 0
   （`AGPL` 字样只出现在说明文档里，且是在声明「不接受 AGPL 代码」）。
2. **CI 强制检查**：`.github/workflows/ci.yml` 的 `license-guard` job 会在任何源码文件
   出现 AGPL 标记时直接失败。
3. **提交需带 DCO 签名**：每个提交必须包含 `Signed-off-by:`，等于贡献者声明「这段代码是我写的，
   或者我有权按 MIT 提交」。见 `CONTRIBUTING.md`。
4. **上游技能包是 MIT**：上游仓库的 LICENSE 为 MIT，可再分发。

## 如果你要引入 AGPL 项目的代码

不要直接合入。两条路：

1. **重写**：理解行为后用本项目的结构与命名重新实现（并在这里登记一行）。
2. **隔离**：做成可选外部进程 / 独立子项目，以 AGPL 单独分发，通过 CLI 或 HTTP 调用，
   本插件本体保持 MIT。这种「聚合而非衍生」的做法需要单独评估，不要默认成立。

## 这份文件怎么维护

新增来源时，在上表加一行；引入任何上游文件时，写清**仓库 + 提交哈希 + 许可**。
PR 模板里有对应勾选项。

# 参与贡献

## 这个项目做什么

Hermes Agent 桌面端的**长篇小说**写作插件。范围是明确的：

- ✅ 小说工作区：文件树、编辑器、版本历史、连续性账本、审校、节奏、文风、卷摘要、灵感、成本
- ⬜ 短剧 / 互动游戏 / 视频解说：**未实现**。技能包原样放在 `skills/_reserved/`，
  接入方式见 README「预留窗口」一节，欢迎把它做出来

不要在没有讨论的情况下改动范围（比如把小说工作台改成通用写作台）。

## 本地跑起来

```bash
git clone https://github.com/IS77488/hermes-ink-write.git "$HOME/.hermes/plugins/ink"
hermes plugins enable ink
hermes gateway run --replace          # 改了 dashboard 路由必须重启网关
```

桌面端侧栏出现「写作台」。改 `desktop/plugin.js` 后刷新窗口即可看到效果；
改 `dashboard/plugin_api.py` 或 `__init__.py` 必须重启网关。

## 提交前必须跑

```bash
python -I -B tests/selftest.py
python -m pip install -r requirements-dev.txt
python -m pytest tests -q
node --check --input-type=module < desktop/plugin.js
node --test tests/*.test.mjs
python scripts/build-desktop.py --check
```

上述示例使用 Bash。PowerShell 可用 `Get-Content -Raw -Encoding utf8 desktop/plugin.js | node --check --input-type=module`
检查语法，Node 20 若不展开路径通配符可用 `node --test (Get-ChildItem tests/*.test.mjs).FullName`。
CI 覆盖 Ubuntu 和 Windows 上的 Python 3.11 与 3.13。API 测试在临时目录运行，模型与网关使用测试替身。

运行 `python scripts/package-local.py` 可生成仅含小说运行文件、使用说明、许可和离线自检的压缩包。
脚本先解压、逐文件比对、执行自检，验证通过后才写入 `dist/`。已有同名文件时用 `--output 新路径.zip` 另存。

## 代码约定

- **桌面插件不能用 JSX 语法**：宿主只解析 `@hermes/plugin-sdk`、`react`、`react/jsx-runtime`，
  必须用 `jsx()` / `jsxs()`。源码维护在 `desktop/src/`，样式维护在 `desktop/workbench.css`，
  修改后运行 `python scripts/build-desktop.py` 生成单文件 `desktop/plugin.js`（`build-css.py` 已保留为兼容入口）。
- **工具处理器永不抛异常**：`ink_workspace` 一律返回 JSON 字符串，错误也包成 `{"error": ...}`。
- **状态写入**统一走 `ink_state.record` 或 `record_analysis`。工具和面板都在本书的追踪目录内加锁，模型请求在锁外执行。
- **`.md` 是投影，`.json` 是权威**：改展示逻辑请改 `ink_state.py` 里的 `render_*` 函数，
  不要在 API 层拼字符串。
- 路径一律走 `_safe()` / `_book_rel()`，不要自己 `Path` 拼接，越界要 400 而不是静默失败。

## 许可规则（硬性）

本项目是 MIT。**不接受**以下来源的代码：

| 来源 | 原因 |
|---|---|
| AGPL-3.0 项目（如 `Narcooo/inkos`） | 传染性 copyleft，会让整个插件必须改成 AGPL |
| 无 LICENSE 的项目（如 `redmaplewww/novel-ai-agent`） | 默认保留所有权利，等于不能复制 |

可以借鉴**思路**，但请自己写实现，并在 PR 描述里说明参考了哪个项目的哪个做法。
需要引入上游项目的文件时，请保持其 MIT 声明并注明来源与提交哈希。

## 提交必须带 DCO 签名

每个提交都要有 `Signed-off-by`，它等于你声明「这段代码是我写的，或我有权按 MIT 提交」：

```bash
git commit -s -m "feat: ..."
```

CI 的 `dco` job 会逐个检查，缺签名的 PR 直接红。忘记签名可以补：

```bash
git commit --amend -s --no-edit     # 单个提交
git rebase --signoff HEAD~3         # 最近 3 个
```

## 来源与清洁室

`docs/provenance.md` 记录了每个文件从哪来。引入任何上游文件时：

- 写清**仓库 + 提交哈希 + 许可**，并在 `docs/provenance.md` 的表格里加一行
- 只借鉴思路时也登记：哪个概念、参考了哪个项目、在本仓库哪实现

CI 的 `license-guard` job 会在源码出现 `GNU Affero` / `AGPL-3` / `SPDX-License-Identifier: AGPL`
时失败。这挡的是「不小心把 AGPL 代码贴进来」，不是法律意见。

## PR 检查清单

- [ ] 只改与标题相关的东西，没有夹带格式化或重命名
- [ ] 离线自检、pytest、Node 测试与 CSS 同步检查均已通过
- [ ] 新增行为补了对应检查（selftest 或 pytest）
- [ ] 改了用户可见的行为，同步更新 `README.md` / `CHANGELOG.md`
- [ ] 没有提交密钥、个人路径、`.env`、`__pycache__`
- [ ] 提交信息用中文或英文都行，但要说清「改了什么、为什么」

## 提交信息

参考现有历史：

```
feat: 审校展示重做
fix: AGENTS.md 标记与模板不一致导致重复追加
docs: 明确只有小说是实现的
```

## 安全问题

不要在 issue 里贴可利用的细节。发邮件给仓库 owner，或先用 GitHub 的
「Report a vulnerability」私密通道。

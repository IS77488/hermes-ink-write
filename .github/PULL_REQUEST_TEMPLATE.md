## 改了什么

<!-- 一两句话说明，别贴整个 diff -->

## 为什么

<!-- 解决什么问题；如果是修 bug，写清触发条件 -->

## 验证

- [ ] `python tests/selftest.py` 通过
- [ ] `python -m pytest tests -q` 通过
- [ ] 改了 `dashboard/` 或 `__init__.py` → 重启过网关并手动点过相关面板
- [ ] 改了 `desktop/plugin.js` → 刷新窗口确认过 UI

## 范围与许可

- [ ] 只改与标题相关的东西，没有夹带格式化 / 重命名
- [ ] 用户可见的行为变化已同步到 `README.md` / `README.en.md` / `CHANGELOG.md`
- [ ] 不含密钥、个人路径、`.env`、`__pycache__`
- [ ] **不含 AGPL 或无 LICENSE 项目的代码**（只可借鉴思路）
- [ ] 每个提交都带 `Signed-off-by`（`git commit -s`）
- [ ] 如新增来源，已在 `docs/provenance.md` 登记
- [ ] 如引入上游 oh-story-dsh 的文件，已注明来源与提交哈希

## 截图（UI 改动必填）

<!-- 改界面的 PR 请附前后对比 -->

# 安全策略 / Security Policy

## 报告漏洞 / Reporting a vulnerability

**不要**在公开 issue 里贴可利用细节。

- 首选：GitHub 仓库页 → **Security** → **Report a vulnerability**（私密通道，只有维护者可见）
- 或者直接联系仓库 owner

请附上：Hermes 版本、插件版本（`plugin.yaml`）、复现步骤、影响范围（能否读到工作区以外的文件、
能否让插件向外部地址发请求）。48 小时内会回。

Please **do not** open a public issue for an exploitable bug. Use
**Security → Report a vulnerability** on this repo, or contact the owner directly.
Include the Hermes version, the plugin version from `plugin.yaml`, reproduction steps, and impact.

## 设计上的安全边界 / By design

| 项 | 约束 |
|---|---|
| 监听 | 插件不自己监听端口；API 挂在 Hermes 网关的 `/api/plugins/ink/*`，默认只听 `127.0.0.1`，需登录会话 |
| 文件访问 | 限定在 `~/Documents/ink-workspaces/`；`_safe()` 用 `resolve()` + 父目录判断，越界返回 400 |
| 目录浏览 | `/browse` 起点 `~/Documents`，`relative_to(home)` 失败即回退，出不了用户主目录 |
| 凭据 | API key 只在服务端从 `config.yaml` / `.env` 读取，绝不下发到页面；仓库内不含任何密钥 |
| 出网 | 只向你在 `config.yaml` 里配置的 `base_url` 发模型请求，插件自身不上传文稿 |

## 不受支持的用法 / Out of scope

- 把网关暴露到公网（插件假定网关只在本机）
- 在共享机器上多人共用同一个 Hermes profile
- 自行修改 `_safe()` / `/browse` 的边界检查

## 已知的第三方行为

`skills/oh-story/story-long-scan/` 与 `story-short-scan/` 内含平台榜单抓取脚本，由上游提供、按原样保留。
它们访问第三方站点，是否符合各平台条款由使用者自行判断，本项目不作保证。

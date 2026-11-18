# Verification

2026-11-18，以 `ac0baef4` 为基线核对 D2-D01。检查范围是启动条件、开箱和验收文档、确认来源及其链接。IM 的运行行为留待对应渠道获准开发后验证。

- `openspec validate defer-im-integration --strict` 通过。归档前 `openspec validate --all --strict` 检查的两项活动变更与一份现行规范均通过。
- 对照用户原话核对 D2-D01、产品 2.12 与 6.2、A7 和 B5。产品 6.1 记录旧版内置加载的现状，6.2 记录重构版对接的启动条件。Python 检查覆盖 14 个变更文件，301 处出链和 215 处入链的本地路径及标题锚点均有效。
- `pnpm check:quality --base ac0baef4` 和 `git diff --check ac0baef4` 均通过。首次准备依赖时 pnpm 提示本机 Node 26 超出 CLI 包声明的 Node 范围，文档格式检查通过。
- `openspec archive defer-im-integration --yes --skip-specs --json` 已完成文档变更归档。归档后的两项全量严格校验、实际路径链接及格式复查均通过。

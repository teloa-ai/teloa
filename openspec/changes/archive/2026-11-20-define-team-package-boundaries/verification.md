# Verification

## 已核对

- 用 `git show` 读取 `ccfdb5eb` 中原业务包方案第 2.2 节的表格。按现行术语映射后，以表格首列逐项比对，12 项顺序与类型均一致，无遗漏或重复。
- 对照八项用户确认核查各自归属的正式文档。三项看板指标各有计入条件，沿用的四项里程碑规则均有新入口。检索现行文档，指向旧研判手册的链接为零。
- 通过 `openspec validate define-team-package-boundaries --strict`，归档前 `openspec validate --all --strict` 三项通过。
- 用 `pnpm check:quality --base ecc4625c` 检查本次文件格式，用 `git diff --check ecc4625c` 检查补丁。逐文件核对变更范围，只涉及现行设计文档和本次 OpenSpec 留档。
- 归档后按实际路径核对 23 份变更 Markdown 的 620 处本地引用，以及其他文件指回它们的 229 处引用，文件和标题锚点均有效。再次运行 `openspec validate --all --strict`，两项通过。

## 运行验收

本轮只交付设计。正式安全运营团队包的制作、市场添加、导入、实际权限、分诊、工单回执与补证看板的端到端验证，按 A7 用例另行实施。

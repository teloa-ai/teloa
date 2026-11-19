# Verification

## 验证范围

基线为 `131a6111`。本轮交付团队资料和里程碑的验收设计。检查手册的资源身份、分析员绑定、内容版本和本地文件引用，逐项对照用户确认的四项规则。

## 已执行的检查

- 将仓内安全运营团队包打成内存 ZIP，使用工作台的 `readIndustryArchive` 读取，以 `validateIndustryManifest` 核对清单。包版本为 `1.0.3`，资源 `security-triage` 为 `1.0.1` 且绑定给 `security-analyst`。导入取得的手册与源文件逐字节一致，包含四项业务规则。
- 运行 `node --test packages/client/ui-workbench/tests/industry-manifest.test.ts packages/client/ui-workbench/tests/industry-archive.test.ts tests/正式数据准备边界.test.js tests/行业资源类型一致性.test.js`，29 项全部通过。
- `openspec validate define-soc-team-milestone --strict` 通过。归档前运行 `openspec validate --all --strict`，共三项通过。`pnpm check:quality --base 131a6111` 与 `git diff --check 131a6111` 均通过。
- 归档后按实际路径复核变更文档发出的 369 个本地引用，以及其他文档指向这些文件的 154 个引用，路径和标题锚点均有效。再次运行 `openspec validate --all --strict`，两项通过。

## 留待实施的运行验收

- 暂停采集并恢复，核对告警历史、重复回查、来源变化时间未知及记录缺口。
- 用户启用计划后，网页交办与自动分诊竞争同一调查，明确重查留下关联。
- 用户批准后建单，在目标已写入而回执未达时断开 Node，重连后核对目标系统只有一张对应工单。
- 让列明证据缺口的初判报告通过验收，逐项核对看板计数与下钻证据。

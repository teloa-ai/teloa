# L04 核对发布与撤回的原请求

原工作台遇到未知结果时会保留来源版本、接收方和核对入口。新工作台从来源面板、发布记录或副本阅读器核对时，向平台查询该请求的回执。查到回执即可结束核对，查不到时由本人决定是否按原内容再提交。[操作说明](../../../../docs/teams/artifact-publications.md)

| Firefox 宽度 | 原发布面板的待核对入口                                                 | 新工作台查不到回执后的选择                                              |
| ------------ | ---------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| 1280 像素    | [桌面原图](skeleton-screens/original-publication-recovery-desktop.png) | [桌面工作台](skeleton-screens/current-publication-recovery-desktop.png) |
| 390 像素     | [窄屏原图](skeleton-screens/original-publication-recovery-narrow.png)  | [窄屏工作台](skeleton-screens/current-publication-recovery-narrow.png)  |

原图使用 `61192a3b` 的 `ArtifactPublicationPanel.tsx` 渲染合成的待核对记录。新图从当前工作台的业务记录进入，用真实 PostgreSQL 保存选定的字段、接收范围及最终副本。核对读取的回执只含副本标识和摘要。从任何入口核对都需要本人登录，并匹配操作类型、请求号和完整原命令的指纹。[工作台核对入口](../../../../packages/teloa/workbench/src/client/artifacts/PublicationRecovery.tsx)

- 平台已经发布但浏览器丢失回执时，刷新并从「资料 → 发布记录」检查。一次发布写请求、一次只读查询，得到同一个副本。
- 在发布业务记录和撤回报告副本时，分别模拟原请求未送达。点击核对后，接收方范围维持原状。明确重提后，平台收到相同请求号和内容。撤回已经生效但答复中断时，只读查询找回撤回回执，另一份业务记录副本仍可读。
- 发布事务仍持锁时发起核对，查询等原事务提交后返回对应副本。匿名、员工视角和原请求指纹不符各有拒绝用例。[浏览器操作](../../../../tests/community/artifact-publications-browser.test.mjs) · [并发写入与回执](../../../../tests/community/artifact-publications.test.mjs)

从仓库根目录串行运行上述两个测试文件和 `tests/community/project-publication-rules.test.mjs`，5 项全部通过。最后一次工作台构建后重跑前两个文件，3 项全部通过。平台与工作台的 TypeScript 检查均通过。

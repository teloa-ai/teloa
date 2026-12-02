# B05 找回首次创建的草稿

原版 `61192a3b` 的搭建目录在创建结果未知时保留一张带草稿名的恢复卡。新版沿用原卡片的图标、标题和排列，点「查找原草稿」核对平台记录。两组图均取同名的虚构草稿。原版渲染待恢复的样例，新版从实际平台已提交、浏览器未收到回复的那次请求进入。原恢复卡 `61192a3b:packages/client/ui-workbench/src/client/BusinessBuilderDirectory.tsx` · [新版表单](../../../../../packages/teloa/workbench/src/client/resource-drafts/CreateDraftForm.tsx)

| Firefox 视口 | 原版                                                                 | 独立工作台                                                            |
| ------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1360 × 900   | [桌面恢复卡](skeleton-screens/original-builder-recovery-desktop.png) | [桌面查找草稿](skeleton-screens/current-builder-recovery-desktop.png) |
| 390 × 844    | [窄屏恢复卡](skeleton-screens/original-builder-recovery-narrow.png)  | [窄屏查找草稿](skeleton-screens/current-builder-recovery-narrow.png)  |

- 在首页入口填写名称和目标团队，转到市场制作入口，再返回首页并刷新。原名称末尾的两个空格和选中的目标团队仍在。
- 平台创建成功后截断回包，另一端把同一草稿改到第 2 版。恢复卡收到摘要不符的回执时仍留在原页，键盘再次查到原请求和正确摘要后，打开原团队中草稿的第 2 版。浏览器只发出一次创建。未登录读取回执返回 401，以员工身份读取返回 403。
- 从市场建立另一草稿，第一次提交在送达前中断。本人刷新、查回执收到 404，再点重试时，请求号、标题和目标均和第一次相同。最后平台恰好有两份草稿，各自有不同的创建编号。[浏览器及平台用例](../../../../../tests/community/resource-draft-creation.test.mjs)

2026-11-25，公开协议、平台和工作台构建通过，工作台类型检查通过。新建恢复、原有编辑与采用、接口和翻译键四份用例共 5/5 通过，耗时 64.4 秒。桌面对图时发现恢复卡占满了本应并排放两个草稿的整行，加入列宽断言后该用例失败。恢复与已保存草稿共用原来的网格后，桌面卡片宽 520 像素，窄屏卡片宽 350 像素。上述四份用例重新全部通过，5/5，耗时 71.4 秒。[创建和采用规范](../../2026-12-02-integrate-community-backend/specs/team-resource-provisioning/spec.md#scenario-首次创建草稿的回包丢失) · [操作说明](../../../../../docs/teams/resource-drafts.md)

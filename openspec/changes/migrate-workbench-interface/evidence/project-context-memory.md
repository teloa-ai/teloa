# T02 在项目上下文中查阅已保存记忆

跨项目分享、接收方核对新版和逐人查据的后续验收见[分享一版项目记忆](project-memory-sharing.md)。

原入口取自 `61192a3b` 的 `ProjectWorkspace.tsx` 和 `ProjectContextPanel.tsx`。独立工作台从同一书本入口进入，正文与版号取自平台的项目记忆接口。以下采用相同的中文、浅色、项目名和虚构内容，截图范围是展开的一条记忆。[T02 迁移要求](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t02) · [记忆条目](../../../../packages/teloa/workbench/src/client/memory/MemoryEntry.tsx)

| 视口            | 原工作台                                                         | 独立工作台                                                            |
| --------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
| 桌面 1366 × 860 | [展开记忆](skeleton-screens/original-project-memory-desktop.png) | [正文与依据入口](skeleton-screens/current-project-memory-desktop.png) |
| 窄屏 390 × 844  | [展开记忆](skeleton-screens/original-project-memory-narrow.png)  | [窄屏正文与操作](skeleton-screens/current-project-memory-narrow.png)  |

Firefox 通过原书本入口新增正文，使用键盘展开、纠正并打开本人提供的依据。再从另一请求归档项目，已经打开的纠正表单随之关闭；用户仍可取消或确认撤回。列表复核权限时只保留展开条目的编号。复核成功后回到原条目，撤权后收起正文。原版同一行的跨项目分享及采用为个人偏好，仍须分别核对接收方和来源授权。[浏览器与项目归档用例](../../../../tests/community/project-context-memory.test.mjs)

另一组窄屏操作先在同一项目共享同一资料的第 1、2 版，员工所在团队没有这份资料。选择依据时可切换两个范围；切换后必须重新选择。用户选第 1 版并打开原文，随后只移除第 1 版。公开接口与页面均收起依赖它的记忆；仍获准的第 2 版继续出现在项目里。[资料和记忆的归属](../../../../docs/teams/scoped-memory.md)

提炼用例使用本地合成模型。请求到达模型后归档项目，再放行回答；平台记录原请求失败及归档原因，数据库保留归档前的正文。重复原操作可查回旧回执。新保存、纠正、提炼均被拒绝；再撤掉该员工的独立资料授权，打开该提炼的记录也会被拒绝。[平台校验](../../../../packages/teloa/platform/src/domains/memories/store.ts)

2026-11-25，项目记忆、员工记忆的浏览器与来源边界、平台辅助提炼及项目规则共五份测试。最终 12/12 通过，耗时 45.1 秒，无跳过或取消。较早的 11/12 中，打开的编辑窗口在重新取数时已收起，项目页的归档状态还在更新。最终用例明确等待「添加记忆」随归档消失，再核对操作和回执。

## 核对来源时用 Escape 返回

2026-11-25，独立检出 `c1f3125b` 有一次从依据抽屉按 Escape 后找不到「纠正记忆」。同一检出原样重跑项目记忆文件，3/3 通过。随后在 Firefox 暂停名单的重新读取，复现了按键之前依据抽屉已经消失的情况。

依据抽屉现在保留在前台，重新核对时立即隐藏原文。此时按 Escape 只关闭当前抽屉，原项目上下文仍可继续操作。失去来源后，已打开的正文和依据从界面收起。联跑项目记忆、员工记忆和提炼日历三份测试，5/5 通过，耗时 70 秒。[控制回包时机的浏览器用例](../../../../tests/community/project-context-memory.test.mjs) · [员工来源撤权](../../../../tests/community/memory-browser.test.mjs)

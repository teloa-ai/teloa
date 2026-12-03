## 实际验证

- `pnpm build:community-native` 通过。对 protocol、node-dsh-adapter、node、workbench 的 TypeScript 项目执行编译检查通过，采用当前 DSH `0.2.2-rc.5`。
- `node --test --test-concurrency=2 tests/community/{composer-triggers,conversation-feedback,conversation-management,node-protocol-versions,group-composer-tools,dsh-continuation}.test.mjs` 首轮 20 项中 19 项通过。旧测试把反馈写死为第二个候选，现按 DSH 顺序逐项确认目标、计划和反馈；重跑 `node --test tests/community/conversation-feedback.test.mjs` 三项通过。
- `composer-triggers` 在临时 PostgreSQL、两个个人 Node、真实 DSH 驱动和本地测试模型上覆盖目标设立与完成、计划开关、压缩、权限与环境切换、日志 ZIP 解包、回退的原对话及副本、引用会话消息进入模型请求。Firefox 覆盖桌面 1440px 和窄屏 390px、输入行中间的光标、搜索带空格的文件、目录进入与引用，以及菜单几何和键盘焦点。
- `pnpm check:quality --base fba77839` 通过。上游文件引用语法的控制字符判断使用 Unicode Cc 字符类别，与原接受范围一致。
- 验证使用本地模型服务应答和临时工作目录；未调用外部生产模型或部署服务。

补充核验发现来源检查未登记非 UI 包中的浏览器语法。补全该包及 `src/grammar.ts` 入口后，`pnpm check:workbench-sources` 和指定含两个固定提交的上游 Git 仓库运行 `pnpm check:workbench-sources --dsh <checkout>` 均通过，53 个页面均有迁移目标。

## Workflow follow-up

- 严格校验变更，归档并同步主规范。Git 提交采用 DCO 签署。

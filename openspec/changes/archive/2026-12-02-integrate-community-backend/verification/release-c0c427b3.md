# c0c427b3 社区版交付验收

2026-12-02，从 DCO 签署提交 `c0c427b33d0746e7745f900d8e01c20fdd579b12` 制作社区发行源码包。运行 `pnpm community:pack --output <发行包>`，SHA-256 为 `d1d59e95b80d96e9f7097152973c9e2a9f5f83761a9727fcdd97d3a902f90086`。[源码包入口](../../../../../scripts/release/community-package.mjs)

## 验收基线

独立检出 `4f56b345` 的标准社区回归共 537 项，529 项通过、6 项失败、2 项按环境条件跳过。三个 Firefox 用例用回环直连复验，两个项目复盘用例在 Node 能力协商修复后复验。五个原用例均包含在 `72aefc3a` 独立检出的 23 项通过记录内。两项条件用例在具备手机浏览器、本地模型及合成录音的环境补验。余下一项翻译键检查在 `c0c427b3` 修复。保留全量及各专项的原始计数。[全量回归原始结果](community-suite.md#独立全量回归及差异复验--2026-12-02) · [冻结候选的 23 项专项](release-72aefc3a.md#协议和工作台回归)

`git diff 72aefc3a c0c427b3 -- packages/teloa` 只变更五处文案引用。主聊交办、计划、技能移出、任务草稿里的四个取消按钮复用现行「取消」，项目草稿卡复用「未保存草稿」。平台、Node、Worker、执行器和工作台交互逻辑均无变化。[翻译检查](../../../../../tests/community/workbench-message-keys.test.mjs)

与原版对照的 53 行资料、手机读屏、手机录音和首屏计时按实测构建记录。系统应用入口测试核对原 Node、回环证明、交给系统启动器的动作和路径，实际桌面应用窗口未验。[工作台验收](../../2026-12-02-migrate-workbench-interface/verification.md#4f56b345-的逐页核对与五项日常工作--2026-12-02) · [手机录音](release-4f56b345.md#手机浏览器录音) · [系统应用入口](../../2026-12-02-migrate-workbench-interface/evidence/desktop-open-actions.md)

## 工作台差异复验

在签署源码的独立检出冻结安装及构建，串行执行七个社区测试文件（`workbench-message-keys`、`dialogue-assignments`、`conversation-plans`、`project-directory-browser`、`skill-edition-usage`、`work-home`、`daily-work-keyboard`）。13 项通过 11 项，无跳过或取消，用时 292.3 秒。通过项包含 2458 个文案键、计划卡回执、项目草稿确认、团队移出技能、任务草稿及十种语言的首页。

纯键盘用例已提交任务，接口也返回待验收，页面等待该状态超时。另一个项目交办用例在导航后等待对话上下文或历史响应超时。用相同独立构建以 Firefox 回环直连串行复跑，记录页面响应，保留原业务断言，2/2 通过，零失败、跳过和取消，用时 38.5 秒。键盘仍验证五项工作及零指针输入，项目交办可在丢失回包后凭原编号回到原消息。[键盘用例](../../../../../tests/community/daily-work-keyboard.test.mjs) · [项目交办用例](../../../../../tests/community/dialogue-assignments.test.mjs)

## 发行包联验

- 独立检出、解包后离线构建与正式 Linux arm64 平台镜像的 723 个工作台文件逐一核对 SHA-256，一致。平台、Node、Worker、执行器四个镜像分别校验 28 份许可与版权声明。禁网只读运行的平台镜像独立载入上游 Cordis `3.18.1`，运行依赖没有 DSH。Worker 镜像的五份历史重放全部通过。[发行构建](../../../../../.github/workflows/ci.yml) · [Temporal 历史重放入口](../../../../../packages/teloa/worker/tests/history-replay.test.mjs)
- 无网络条件下，用同一份安全运营包打开三条虚构示例记录，也能新建空正式团队。浏览器对外请求为零。发行包的 pnpm、Compose 安装在独立环境 2/2 通过，零失败、跳过或取消，用时 148.6 秒。两种运行报告的组件、数据库版本及 Worker 程序一致。[断网开箱](../../../../../tests/community/example/release.mjs) · [安装验收](../../../../../tests/community/run-suite.mjs)
- 在独立的 Compose 安装冷恢复业务库、Temporal 两个库和 11 个持久卷，读回原生会话、失败接续位置、原团队环境和第 1 版报告。部分恢复失败时回滚。凭据条件不足会停下，恢复后的在途批准可以拒绝。已办结及断线待确认的工作各按原单据只写一次并查回一次。[冷恢复实测入口](../../../../../tests/community/recovery/acceptance.mjs)
- 正式镜像的后台批准与断线核对产生 35 条 Temporal 历史事件。批准后原目标收到一次写入和一次回查，拒绝、撤权、过期和收回授权后的写入均为零。容器隔离检查核对非 root 执行、只读输入、禁网和回收。这组发行联验的安装、重放、恢复及后台检查均退出 0，未使用用户的 SOC 环境资料。[后台实测](../../../../../tests/community/background/acceptance.mjs) · [工具隔离实测](../../../../../deploy/community/check-tool-isolation.mjs)

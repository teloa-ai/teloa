# 7e81277a 工作台验收

2026-12-01，在 macOS 上用签署提交 `7e81277a` 的独立检出运行七个社区浏览器测试文件。11 项通过，零失败、取消或跳过，用时 388.9 秒，退出码 0。独立检出、正式源码包和当前工作树构建出的 701 个工作台文件逐字节一致。[正式源码包与镜像](../../2026-12-02-integrate-community-backend/verification/release-7e81277a.md#源码与制品)

| 入口              | 本轮实际核对                                                                                                                                                                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 登录和工作台外壳  | 单独打包平台并去除 DSH、Node 适配依赖。首次登录后访问 11 个视图，再核对退出登录。 [用例](../../../../../tests/community/workbench-login.test.mjs)                                                                                                     |
| W03 日常工作      | 纯键盘完成交办、查看进度、核对证据和完整参数、批准与验收。核对任务和平台回执。 [用例](../../../../../tests/community/daily-work-keyboard.test.mjs)                                                                                                    |
| C03 原任务与批准  | 两个标签页保持同一批准、完整参数及回执。无事件流时也能补读决定。历史翻页能找到对应任务，切换对话后按当前范围取数。 [用例](../../../../../tests/community/conversation-task-cards.test.mjs)                                                            |
| C03 能力和成果    | 打开原能力查询结果。按所选对话核对任务、报告返工稿、文件及引用资料，团队 Node 离线时仍可打开已确认报告。 [能力](../../../../../tests/community/capability-tool-card.test.mjs) · [概览](../../../../../tests/community/conversation-overview.test.mjs) |
| C03、T02 项目回执 | 固定 DSH 对两种 Node 连接方向各用一个新会话。在原工具行和本轮回复打开阶段成果、调整及复盘。断开 Node 后仍能核对原成果和固定报告。 [用例](../../../../../tests/community/project-milestone-node.test.mjs)                                              |
| M03 已装应用      | 十种语言逐一验证键盘刷新，核对桌面和窄屏的选中分类。全局目录未显示团队应用安装记录按钮。 [用例](../../../../../tests/community/market-installation-languages.test.mjs)                                                                                |

```sh
env -u DEEPSEEK_API_KEY node --test --test-concurrency=1 --test-reporter=tap \
  tests/community/workbench-login.test.mjs \
  tests/community/market-installation-languages.test.mjs \
  tests/community/daily-work-keyboard.test.mjs \
  tests/community/capability-tool-card.test.mjs \
  tests/community/project-milestone-node.test.mjs \
  tests/community/conversation-task-cards.test.mjs \
  tests/community/conversation-overview.test.mjs
```

## 来源与未收口项

对照固定版 DSH 和基准 `61192a3b`，源码命令核对 74 个上游包及 53 行各自的迁入目标和四张截图。原宿主 66 处注册中，42 处已接入、14 处部分接入、8 处仅迁源码，另有 1 处宿主内部和 1 处其他版本。11 处还需接入或复验，其中 8 处也包含待定行为。其余 3 处位于 C03，分别涉及原工具行显示对象、本轮结束的对象汇总、工具过程细节。上述实测覆盖其中已接入的能力、任务、批准和项目回执。剩余原工具按各自可用的调用来源、结果范围及业务对象继续核对。[原宿主注册](../../../../../docs/architecture/entrypoints/workbench-migration/host-registrations/index.md) · [对象回执清单](conversation-object-receipts.md) · [工具过程](tool-process-outcomes.md)

```sh
node scripts/architecture/workbench-source-inventory.mjs \
  --dsh .runtime/upstream/dsh \
  --samples openspec/changes/migrate-workbench-interface/evidence/page-acceptance \
  --require-current-screens --json
node scripts/architecture/workbench-source-inventory.mjs --slots
```

W01–W09、C01–C09、T01–T07 的操作证据和待定入口继续按[工作和对话](page-acceptance/work-and-conversations.md)及[团队和项目](page-acceptance/teams-and-business.md#团队与项目)归档。本轮补齐的结果用于第 3.1–3.3 和 4.1 项，逐页关键动作、失败恢复和独立整轮仍按[迁移任务](../tasks.md)验收。此前同字节工作台的手机读屏和首屏结果沿用原样本。[读屏](daily-work-accessibility.md#2026-12-01--cf92ae44-的正式包手机读屏) · [首屏](first-screen.md#2026-12-01--cf92ae44-的正式包首屏)

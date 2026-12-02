# ea2c21a3 发行候选核验

2026-12-01，从 DCO 签署提交 `ea2c21a3` 生成 Git 源码归档以及 `pnpm release:pack` 的正式社区版源码包。此候选包含项目工具回执编号校验、权限刷新时保留记忆纠正入口，以及相应浏览器用例的更新。[工具回执](../../migrate-workbench-interface/evidence/conversation-object-receipts.md#同类调整申请的回执位置不一致) · [记忆纠正](../../migrate-workbench-interface/evidence/project-context-memory.md#在核对读权时打开纠正编辑器) · [上一候选](release-a23fa69f.md)

| 归档             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| Git 源码         | `f32151dbda6e91b8f044f551425785da97bdeed9e512ff714179f464b3ec4a16` |
| 正式社区版源码包 | `81f9df0fb0c0282ecb00e2359826fc2e0e568f01827edc09b9e09c8c527eebe2` |

macOS 与独立 Ubuntu 26.04.1 arm64 各自核对两份归档的摘要，分别解包、执行 `pnpm install --frozen-lockfile --offline` 与 `pnpm build`。四个构建的 701 个工作台文件路径和 SHA-256 逐项一致。发行清单的九个组件、依赖锁和团队目录摘要已核对，DSH 固定为 `0.2.1-rc.2`。

对比两候选在 macOS 生成的正式包，Node、DSH 适配器、数据接入、工具执行器的编译产物以及 SDK 的 11 个文件逐个相同。平台的一个运行文件和协议的一个运行文件有改动，协议另有三个类型声明改动。Worker 的运行内容相同，内嵌源码映射有差异。[上一候选的版本和内容比较](release-a23fa69f.md)

## macOS 专项

从冻结源码构建串行运行以下文件，16/16 通过，零失败、取消或跳过，用时 126.9 秒，退出码 0。

```sh
node --test --test-reporter=tap --test-concurrency=1 \
  packages/teloa/worker/tests/history-replay.test.mjs \
  tests/community/{daily-work-keyboard,workbench-login,node-protocol-versions}.test.mjs
```

五份真实 Temporal 历史均可重放。Firefox 纯键盘完成派活、查进度、看证据、审批和验收，并核对原回执。独立平台在无 Node、无 DSH 的条件下登录并进入 11 个视图。协议用例核对版本降级时保留未确认的工具和项目回执。[重放](../../../../packages/teloa/worker/tests/history-replay.test.mjs) · [键盘操作](../../../../tests/community/daily-work-keyboard.test.mjs) · [独立登录](../../../../tests/community/workbench-login.test.mjs) · [Node 协议](../../../../tests/community/node-protocol-versions.test.mjs)

## 独立 Ubuntu 专项

从独立冻结源码构建串行运行 `tests/community/{project-context-memory,project-private-preferences,team-resume-preview}.test.mjs`，5/5 通过，零失败、取消或跳过，用时 74.8 秒，退出码 0。确认读权复核时的纠正操作、版本与归档、跨项目使用同一份私人草稿、恢复前核对接单条件和原来源游标。旧候选的两种偶发超时保留在各自整轮，专项未复现。[项目记忆](../../../../tests/community/project-context-memory.test.mjs) · [私人偏好](../../../../tests/community/project-private-preferences.test.mjs) · [恢复团队](../../../../tests/community/team-resume-preview.test.mjs)

本候选的两端构建已就绪。常规整轮按 `node tests/community/run-suite.mjs --serial` 排在各自仍运行的 `a23fa69f` 之后，前一轮及其原始结果继续保留。四份源码构建、上述专项及旧候选的结果按各自提交记录。整轮与最后交接仍待核对。

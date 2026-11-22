# 工程骨架验证记录

## 计划核对 · 2026-11-20

审查基线为 `codex/openspec-workflow` 的 `d29cfd69`。对照 A7-D10、四份开工契约、B2/B3/B8，以及现有 workspace、Compose、CLI 和工作台入口，结论见[开工核对](design.md)。

本轮实际执行的文档检查如下。

- `openspec validate establish-execution-skeleton --strict` 通过。`openspec validate --all --strict` 检查两个活动变更和一份现行规范，三项通过。
- `openspec status --change establish-execution-skeleton --json` 显示四类规划文件齐备。`openspec instructions apply --change establish-execution-skeleton --json` 读取任务进度，13 项待办、0 项完成。
- 静态核对三份能力规范、六项要求、十二个场景、十三项任务与八个验收编号。检查 `docs/` 全部 173 篇文档、活动变更和协作规范的相对链接与标题锚点，并核对从其他文件指向该范围的引用，均有效。
- `pnpm check:quality --base d29cfd69` 检查本轮 11 份改动文件，格式通过。`git diff --check` 通过。

## 前端基准核对 · 2026-11-22

确认时当前工作区干净，`git rev-parse --short HEAD` 为 `61192a3b`。在该快照核对了工作台和公共组件目录、DSH 包版本清单和界面补丁。页面取材和验收使用 [D1 前端迁移基准](../../../docs/architecture/entrypoints/d1-workbench-architecture.md#前端迁移基准)。

用 `git cat-file -e` 核实五处取材路径，检查五处文档链接均指向 D1 同一章节。已跟踪文本中原先误用的基准引用已清理。`openspec validate --all --strict` 三项通过，`pnpm check:quality --base 61192a3b` 与 `git diff --check` 通过。

## 实施与运行证据

骨架正在实施。按[八项验收标准](acceptance.md)逐项追加以下证据，注明偏差及未测原因。

| 验收                | 待登记的运行证据                                                                                   | 状态     |
| ------------------- | -------------------------------------------------------------------------------------------------- | -------- |
| SK-01、SK-02        | 已验公开依赖方向、独立发行包启动、浏览器设密与登录、PostgreSQL 历史读回及撤权。Node 接入随下项合验 | 部分通过 |
| SK-03               | 无 DSH 和模型凭据的 CI 回放、故障位置与连续回执                                                    | 未运行   |
| SK-04、SK-05、SK-06 | 同一真实对话的流式输出、本人决定、目标写入、真实断线与读回。另附拒绝和不可核对用例                 | 未运行   |
| SK-07               | 历史样本、Workflow 重放、审批通知恢复与业务库查询                                                  | 未运行   |
| SK-08               | 整组和组件的内存采样、负载、版本与计入口径                                                         | 未测量   |

### 独立平台与原访客工作台 · 2026-11-22

以九批计划提交 `0a13f393` 为起点，工作分支为 `codex/community-platform-refactor`。本批创建协议、上游 Cordis 平台和 React 工作台三个真实 workspace 包。平台和协议可各自编译成 JS，从临时目录安装平台生产依赖并通过真实 HTTP 访问。

| 范围               | 命令及观察                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SK-01 依赖边界     | `pnpm test:quality` 的八项通过。允许工作台使用协议、领域公开入口、Node 使用新适配器。拒绝旧包、相对路径、TS 别名、类型和动态导入、转导出、CommonJS、领域私有文件、倒置依赖及第三方依赖通过 npm 别名引入 DSH。实际工作台构建另外把解析到的模块记录在 `dist/.teloa-inputs.json`                                                                                                        |
| SK-02 身份与持久化 | `pnpm test:platform` 使用全新的 PostgreSQL 16.15，两个并发设密请求分别返回 200 和 409。重启独立平台后账号、工作空间、通用团队和已确认消息保持同一编号。未登录、会话撤销及密码重置后读取历史返回 401。停用 Cordis 模块后路由返回 404，重装后单次访问只处理一次                                                                                                                        |
| 原界面与生产包     | `pnpm build:platform`、`pnpm build:workbench` 后运行 `node --test tests/community/workbench-login.test.mjs`。Firefox 从原访客导航进入真实设密弹窗，刷新、退出、再次登录后仍为同一账号和通用团队。测试把生产平台打包到独立临时目录，检查其中不能解析 DSH、DSH Cordis 或 Node 适配器，再从该目录正常启动。原工作台迁移证据见[前端记录](../migrate-workbench-interface/verification.md) |

复现开发入口时，在部署者自己的测试环境配置 `TELOA_DATABASE_URL`。构建上述两个包，执行 `pnpm platform setup-code` 获取一次性初始化码，再用 `pnpm platform serve` 打开工作台。初始化码仅用于空库首次设密。平台将口令和登录会话分别以 scrypt 校验值和随机令牌摘要保存。部署机器通过标准输入传入新密码执行 `pnpm platform reset-password`，已有会话随之撤销。

此批另通过全仓 `pnpm build`、两个根类型检查项目及新平台和工作台各自的类型检查。`pnpm check:dsh` 核对固定基线的 320 个包，`openspec validate --all --strict` 通过五项，改动范围的质量检查和八项质量工具测试通过。

此批浏览器实测限于访客入口、账号及刷新。工作台构建当前将十种语言合在一个入口，Vite 提示单个包较大；首屏取样、完整主聊与审批、干净 Compose 组合及内存实测按原任务进行。

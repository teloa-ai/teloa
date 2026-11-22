# 分批计划的验证记录

## 本轮范围

2026-11-22，以当前工作区 `47f474d2` 为起点，核对已有工程骨架、前端逐页清单与新编制的[后端总计划](../../../docs/architecture/foundation/a7-refactor-plan/index.md)。验证对象是规划文档、依赖关系、来源引用和 OpenSpec 结构。产品运行证据由对应实施批次补入。

## 已执行

- `openspec validate --all --strict` 通过四份活动变更及一份正式规范。`openspec status --change integrate-community-backend --json` 显示提案、设计、增量规范和任务四项规划材料齐备。
- `openspec instructions apply --change integrate-community-backend --json` 只读核对任务统计，为 0/29。骨架、前端与本变更按各自清单记录进度。
- 对总表、Mermaid 依赖图和任务分组作交叉检查。9 批、10 条直接依赖，无循环。两组并行批次均有明确的汇合点。五个增量规范目录与提案逐项匹配，每项都有对应的实施任务和可检验场景。
- 按当前七份前端清单的显式锚点对照交接表，53 行各出现一次。模块归属表覆盖架构总览的 35 项。与 `git show 47f474d2:<路径>` 中的任务行逐行比较，骨架原有 13 项、前端原有 16 项全部原样保留。另核对了 SK-01 至 SK-08 的八个验收锚点。
- 用 Python 核查 195 篇架构和产品等项目文档、现行 OpenSpec 与指向它们的本地 Markdown 引用。检查 2,763 个出向引用和 106 个来自范围外的入向引用，文件和锚点均可解析。所有项目文档均可从文档导航抵达，文件名检查通过。
- `pnpm check:quality --base 47f474d2` 检查本次 26 个规划文件并通过。提交前另用 `git diff --cached --check` 检查暂存内容。

## 留待实施

实际启动、数据库恢复、真 Node/DSH/Temporal 执行、浏览器逐页对照、容量与安全运营端到端验收均留在[相应批次](tasks.md)。后续按批记录版本、命令、对象号、预期与实测、异常分支和签署提交号。涉及实际环境的记录只提交可公开的合成数据和脱敏结论。

## R01 骨架交接 · 2026-11-22

从全新 Compose 重新验证固定版 DSH、DeepSeek 官方默认模型、Firefox、PostgreSQL、Temporal 和可信 Worker。工作台能从原输入框交谈，并从同一对话明确交办、本人批准、在 Node 断线后核对原操作。离线脚本使用相同的 Node 协议和真实 PostgreSQL。R02 可复用工作空间、Node 归属、请求去重及批准接口。[八项验收与可复现证据](../establish-execution-skeleton/verification.md)

## R02 团队包准备、账号和授权 · 2026-11-22

- `pnpm test:platform` 使用一次性 PostgreSQL。发行目录和本地文件预检返回同样的 16 项资源，涉及 11 类。只含资料的独立包可以建立零来源团队。数据库在插入过程中强制失败后，团队、员工和准备回执均未残留。两份相同请求并发重试取得同一结果，同号改参返回 409。明确另建时得到不同团队、员工身份与环境编号。定向采用一个看板得到含依赖在内的五项资源。签名有效的目录更新可用，损坏签名和回退版本被拒绝，原目录仍可读。[平台集成测试](../../../packages/teloa/platform/tests/team-preparation.test.ts)
- `pnpm test:team-preparation` 使用 Firefox、独立 PostgreSQL 和分别配对的 WS Node。浏览器从原市场卡片、本地文件选择器及资源目录完成采用，在设置页保存凭据并建立账号，在员工页绑定账号、授予和撤销工具。切到另一团队后无法选择前一团队的账号。[工作台操作测试](../../../tests/community/team-market.test.mjs)
- 凭据加密迁入自当前基线 `packages/harness-dsh/src/credentials/envelope.ts`，重新验证密文保管、更换密文所属对象、篡改认证标签、版本冲突、轮换及撤销。测试通过实际 HTTP 和可信适配入口检查跨团队绑定被拒。甲团队两名员工绑定同一账号，获准的员工能调用工具，另一名员工请求被拒。平台主密钥文件仅对运行账号开放。[授权和密文测试](../../../tests/community/team-access.test.mjs)
- 本轮环境联验对象为有独立密钥的协议进程。完整 R02 还要核对真实团队容器，以及采集与计划共用的事实契约。正式包的虚构示例、真实来源、调查和报告交付纳入 R05。[分批任务](tasks.md)

### 两个团队容器及助手的实测

`pnpm test:team-environments` 从空 Compose 部署启动真实平台、PostgreSQL、Temporal、Worker 和助手容器。采用同包的两支团队各自准备默认容器，绑定不同的连接、采集账号、员工账号和模型。两名员工分别在本团队启用和暂停；同一团队内独立调用授权的用例见上一节。[容器联验](../../../tests/community/team-containers.mjs)

三套环境有不同的配对身份和持久卷。本团队的第二个进程可以读取首个进程留在工作目录的交接文件。以容器内 UID 0 读取时，只能看到本环境写入的标记；工作容器没有平台凭据卷、数据库卷或宿主 Docker 接口。关掉乙容器，甲的 Node 身份和准备状态保持可用。手动恢复乙容器后原文件仍在，撤销配对后重复准备被拒。不存在的团队不会创建任何工作卷。

同一轮采样中，七个常驻服务合计空闲约 480 MiB，并发读写工作目录期间采到的最高值约 481 MiB。该轮只测本地文件和控制连接。真实模型流式回复及单次交办的测量在 R01 独立记录。[原始样本及统计范围](evidence/team-environments.json)

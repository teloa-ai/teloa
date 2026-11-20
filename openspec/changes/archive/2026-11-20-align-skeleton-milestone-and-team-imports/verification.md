# Verification

2026-11-20，基线 `4e7cd089`。本次核验设计与协作规范。

| 评审项        | 核对依据与结果                                                                                                                                                                                                                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 7 · 骨架      | 对照 A1 执行接口、B3 和 D1。A7 骨架列出直接对话、由 Temporal 推进的后台操作、审批前后及重连后目标记录的实际数量。A0、B3、A7 的默认组合空闲内存及峰值均安排在骨架阶段。安全运营仍是首个业务可用里程碑。                                                                                                     |
| 8 · 模拟 Node | 对照 Node 协议的 `command`、`ack`、`received` 和 `reconcile`，核对离线脚本的事件和预期结果。上游脚本能在普通事件流产生文本、工具事件和进程退出，Teloa 的传输故障由测试端按本项目协议重现。[OAR v0.118.0 源码](https://github.com/botiverse/oar/blob/v0.118.0/packages/oar/src/testing/scripted-runtime.ts) |
| 9 · 新旧包    | 基线 workspace 扫描 `packages/*` 与 `packages/client/*`，新根 `packages/teloa/` 尚未创建。`pnpm exec eslint --print-config packages/backend/src/index.ts` 和根配置均未发现已启用的导入边界规则。AGENTS.md、新的治理条款与 A6 对旧包引用和审查复用的要求一致。                                              |
| 10 · 整包导入 | 对照 C1、C2、C10、B1、时序图、产品原文及摘要。已区分另建与重试、整包与选取他包资源，以及新模板招人和更新现有员工。现行描述已替换，旧结论的来源仍可在历史决议中查到。                                                                                                                                       |

## 实际检查

- `python3 check_decisions.py` 核对四项决议、各自的关联专题和旧导入表述，检查产品代码及运行配置无差异。
- `python3 check_links.py` 检查 167 份现行文档、AGENTS.md、治理规范与本变更的本地引用，链接、锚点、文件命名及导航可达性通过。
- `node render.cjs` 在 Chrome 中以明暗两种主题渲染 21 张 Mermaid 图，含调整后的团队包准备时序图，全部通过。
- `openspec validate align-skeleton-milestone-and-team-imports --strict`、`openspec validate --all --strict`、`pnpm check:quality --base 4e7cd089` 和 `git diff --check` 通过。

## 留到骨架与产品实施时验收

骨架变更要提交可运行的模拟 Node、ESLint 正反样例、真实 DSH/Temporal 的端到端记录和默认部署的内存实测。首版导入功能实现后再验证新建、重复请求和依赖冲突。此次交付没有这些运行结果。

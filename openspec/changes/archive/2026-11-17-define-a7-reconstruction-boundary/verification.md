# Verification

## 范围与依据

- 日期：2026-11-17；变更前基线 `b14a0fbf`；本轮只落实 A7-D01–D03 的文档留档。
- A7 独立专题记录新设计、不承接旧数据与服务、最终清理；产品原文 4.1、2.17 及摘要同步替代关系，保留新实现的产品目标。
- A1/A3/A6、映射、导航、决议与活动工程设计同步范围；A5 的开发条件、后续数据保护和 A7 其他未决状态保留。
- 旧代码及其清理尚未实施，没有修改 README、源码、依赖、配置、运行数据、主规范或既有归档；没有操作服务、合并、推送、发布或部署。

## 实际检查

- 修改前执行 `pnpm exec prettier --check docs/product-concepts-and-boundaries.md docs/product-concepts-summary.md`，退出 1：两份产品文档原本存在格式差异。本轮按改动文件整理格式，语义变化另行核对。
- 已逐项核对 A7-D01–D03、产品旧决定替代、清理要求、新架构后续数据保护与 A7 待讨论状态一致。
- 对产品原文、摘要及架构映射的基线运行相同 Prettier 格式化后再比较，排除表格与空白差异；产品语义变化仅为本次重构边界、命名收尾和老安装迁移要求替代。
- `python3 /tmp/teloa-a7-check.py` 通过：18 份预期文档和变更记录，A7-D01–D03 及替代关系一致，历史决议保留，291 处本地链接与锚点有效。临时核对脚本不提交到项目，不是产品行为测试。
- `pnpm check:quality --base b14a0fbf` 通过：选择 18 份改动文件，格式检查通过。
- `openspec validate --all --strict` 通过：归档前 3 项通过、0 失败；本变更使用 `skip_specs: true`，未把重构目标作为已完成产品规范。
- `git diff --check` 通过，无空白错误。
- 归档后复核：同一文档核对仍为 18 份文件、291 处本地引用有效；质量检查和空白检查通过。`openspec validate --all --strict` 为 2 项通过、0 失败，已归档变更不再计入活动项，其归档前结果见上文。

## 未运行与限制

本轮无运行行为变更，不运行产品功能、旧数据迁移、服务升级或恢复测试；文档校验不证明新架构、干净安装或旧代码清理已通过验收。README 继续按用户要求暂缓更新，外部文档站与其他仓库未同步。历史验证与既有归档保持原始基线和日期。

## Workflow follow-up

`openspec instructions apply` 确认 3/3 项完成、状态 `all_done`；`openspec status` 与 `openspec list --json` 确认规划及任务完整，规范增量跳过。`openspec archive define-a7-reconstruction-boundary --yes` 已归档到 `2026-11-17-define-a7-reconstruction-boundary`，正式文档与活动工程设计的引用已同步并复核。

文档以 DCO 提交，实际编号以 Git 记录为准。A7 其他发布策略待讨论，代码重构与旧实现删除留在后续实施范围内。

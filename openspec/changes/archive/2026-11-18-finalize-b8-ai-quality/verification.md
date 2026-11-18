# Verification

## 静态核对范围

比较基线为 `37f13123`。将 B8 归属、核验、案例、回归四项决议对照该提交的讨论稿与用户确认。开发评测追溯使用的版本和观察到的行为。线上新建持续计划或业务动作的默认验收方仍为用户，批准与外部回执分别核对。

OAR 按正式发行版 `v0.118.0`（提交 `a2fcd663ebba6db3c53ac9b0529e67c4d84dcf73`）核对包声明、DSH 版本门槛、启动与权限模式、回放测试、脚本化测试入口与许可证，并对照 Teloa 的固定 DSH 配置、执行接口和 Node 协议。OAR 为调研记录，组件选型待决定。

## 实施与评测范围

本轮只核验文档。案例实现、真实模型复测、业务行为验收和 OAR 接入试验均留后续。

## 文档检查结果

- 用一次性只读脚本核对改动范围、B8 四项用户决定、产品验收默认值和架构议题状态。共 18 个文档和元数据文件，344 处出链、143 处入链的本地路径及标题锚点均有效。
- 对 OAR 的发行标签执行 `git show` 核实 12 个上游引用，核对版本下限、DSH 启动方式、原生审批处理、测试导出和许可证。此次未安装 OAR，也未调用模型。
- `pnpm check:quality --base 37f13123` 检查 18 个变更文件，格式通过。`git diff --check 37f13123` 通过。
- `openspec validate finalize-b8-ai-quality --strict` 通过。归档前的 `openspec validate --all --strict` 覆盖两项活动变更和一份规范，三项均通过。
- `openspec archive finalize-b8-ai-quality --yes --skip-specs --json` 已归档。用归档后的实际路径复核链接、格式与差异均通过。再运行 `openspec validate --all --strict`，剩余一项活动变更和一份现行规范均通过。

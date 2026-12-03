## 发布包与构建

- `npm view dsh-context dist-tags.latest --registry=https://registry.npmjs.org` 返回 `0.90.1`；`npm pack dsh-context@0.90.1` 与上游标签 `v0.90.1` 对应。Node 固定依赖与工作台提供的脚本取自同一 npm 版本。
- 浏览器脚本 SHA-256 为 `6529fbb6d20b67b0b438ebf55692780fcdea77bcaae4726cba240ebb5615b927`；Apache-2.0 许可证 SHA-256 为 `919857728c4e1d0f76be03af00437d9910c943f883d04c8c58a6a0cb1c3225b0`。测试对照已安装包逐字节核验构建产物。
- `pnpm install --offline --frozen-lockfile --ignore-scripts`、`pnpm build:community-native`、workbench、node-dsh-adapter、node、platform 与 protocol 的 TypeScript 检查均通过。
- `pnpm check:workbench-sources` 和对本地完整上游固定提交运行 `pnpm check:workbench-sources --dsh <checkout>` 均覆盖 53 个工作台页面。`pnpm test:repo` 通过 25 项。

## 会话验证

- `node --test --test-concurrency=2 tests/community/{composer-inspection,composer-triggers,conversation-feedback,conversation-management,node-protocol-versions,group-composer-tools,dsh-continuation}.test.mjs` 最终 24 项通过，包含 HTTP 访问新许可证的字节核验。
- `pnpm check:quality --base 6c8e1f75` 通过。

- Firefox 使用临时 PostgreSQL、真实 Teloa Node、DSH `0.2.2-rc.5` 与本地合成模型服务。通过底栏图标和 `/context` 打开原生面板，展开系统提示词、工具定义、用户消息、调用参数和真实文件读取结果，修改并保存该对话的时间线粒度。界面检查包括暗色主题和 1540、390、320 像素三个宽度。
- 实际读取两步请求、文件操作和耗时分项，验证原生 delta，并从同一会话的两条已执行 shell 命令中按游标翻页。未登录、员工视角、未知会话、额外查询参数和未协商新版能力的 Node 均受到相应限制。
- 集成测试发现直接替换发行包会丢失请求时间线并缺少宿主界面钩子，320 像素下也曾出现水平溢出。对应测试覆盖这些回归。
- 本次验证针对私人主聊上下文浏览器。上游面向整个 DSH 宿主的多会话编队、全局设置和提示词注入不在该授权入口中。未在生产环境或物理手机部署测试。

## Workflow follow-up

- 严格校验 OpenSpec，归档并同步主规范，执行分支质量检查后签署提交。

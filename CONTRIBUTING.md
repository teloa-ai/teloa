# Contributing to Teloa Community

欢迎通过 Issue 提交问题或功能建议，通过 Pull Request 提交改动。请描述问题、改动后的行为和验证方式，保持改动范围明确。

开发前先读 [项目文档导航](docs/index.md)、[AI 开发规则](AGENTS.md) 和 [开发流程](docs/development-workflow.md)。非平凡功能与重构使用 OpenSpec 留存设计依据、决定、任务和验证。产品或架构的重要未决事项先让用户确认，再实施依赖该决定的部分；已经确认的范围与普通实现细节无需重复审批。

源码运行与测试命令见 [README](README.md)。修改接口时请同步契约、客户端与后端测试；DSH 依赖必须保持与 `config/` 中的固定基线一致。

请勿提交凭据、运行数据、个人配置或生成产物。重大安全问题请按 [SECURITY.md](SECURITY.md) 联系 security@teloa.ai。

提交使用 Conventional Commits，并添加 `Signed-off-by`，确认有权按项目许可提供改动；完整声明见 [DCO.md](DCO.md)。

Please use Issues for bugs and proposals, and Pull Requests for code changes. Explain the behavior and validation. Follow the build and test instructions in README, preserve the pinned DSH dependency baseline, and never include credentials or runtime data. Add a DCO sign-off to commits. Report critical vulnerabilities through the private channels described in SECURITY.md.

Start with the [project documentation](docs/index.md), [agent rules](AGENTS.md) and [development workflow](docs/development-workflow.md). Use OpenSpec for substantial features and refactoring. Resolve significant product or architecture decisions with the user before implementing dependent work, and retain the decision source and verification evidence. Existing authorization remains valid.

资源作者可按[AI 员工](https://docs.teloa.ai/develop/employees)、[AI 团队](https://docs.teloa.ai/develop/teams)、[应用](https://docs.teloa.ai/develop/apps)和[SKILL](https://docs.teloa.ai/develop/skills)指南开发；[分享与接收](https://docs.teloa.ai/guides/sharing)说明离线与在线分发，官方市场目录投稿另按[市场贡献规范](https://github.com/teloa-ai/marketplace/blob/main/CONTRIBUTING.md)操作。

Resource authors can follow the [four authoring paths](https://docs.teloa.ai/en/develop/overview) and [sharing guide](https://docs.teloa.ai/en/guides/sharing). Contributing entries to the official catalog follows the separate [marketplace contribution rules](https://github.com/teloa-ai/marketplace/blob/main/CONTRIBUTING.md).

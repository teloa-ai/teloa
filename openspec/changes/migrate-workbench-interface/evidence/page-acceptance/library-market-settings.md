# 资料、市场与设置的逐页验收记录

资源按来源和版本核对。公开评价、实时通话及完整插件面板的启用条件分别见对应的正式设计。 下列每行指向原页面要求，并列出已覆盖的操作或相应测试。前后截图的视口和取样范围以所链接的记录为准。

## 资料

- [L01 资料目录](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l01)。收藏、最近访问和文件夹以资料身份区分同名条目，可在窄屏进入并返回。 [原目录和两个视口](../material-library.md) · [保存、撤回和重试](../../../../../tests/community/material-library.test.mjs)
- [L02 阅读、编辑与跟踪](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l02)。并发改同一版时保留草稿，原文件离线时仍可读平台留存版。「页面信息」能定位引用资料的原消息、任务和当前采用方。 [版本与编辑冲突](../../../../../tests/community/material-versions.test.mjs) · [跟踪的本机文件](../../../../../tests/community/tracked-materials-browser.test.mjs) · [引用去向与页面对照](../material-usage.md) · [独立副本和原版编辑器](../material-copies.md)
- [L03 检索与原文引用](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l03)。从同名资料命中精确打开原版本和段落，撤权时收起已读正文。消息选段保留可回查来源。员工回复可回读原片段。可按所选员工批量加入团队关键词检索，取消和回执丢失后可逐项核对。[批量加入和撤权](../employee-search-batch.md) · [检索管理与试搜](../keyword-index.md)。 [同名资料和片段](../retrieval-excerpts.md) · [消息选段](../message-materials.md) · [原回复来源](../dialogue-material-sources.md)
- [L04 成果阅读与发布](../../../../../docs/architecture/entrypoints/workbench-migration/library.md#l04)。从阅读器核对固定报告和附件再发布，撤回指定副本。Node 文件登记为成果后才可交付。 [成果阅读与证据](../first-delivery-pages.md) · [发布、撤回和只读核对](../publication-recovery.md) · [文件登记和原阅读器](../../../../../tests/community/artifact-publications-browser.test.mjs) · [群内已发布成果和附件](../group-published-artifacts.md)

## 市场

- [M01 官方市场与分类](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m01)。旧目录可浏览且标明兼容状态，可添加版本由平台核验。断网用发行附包，分类变化保留资源身份。 [签名目录与兼容性](../../../../../tests/community/market-compatibility.test.mjs) · [目录筛选](../market-categories.md) · [版本链接、详情抽屉和原条目返回](../market-directory-navigation.md)
- [M02 添加、本地导入与准备](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m02)。从原市场选择包和目标，核对依赖。重复导入可找回原团队，选新版另建才多出一个团队。 [两个来源的预览](../../../../../tests/community/team-market.test.mjs) · [整包另建回执](../team-package-editions.md) · [单个包成员的固定版链接](../market-directory-navigation.md)
- [M03 已添加的团队资源](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m03)。同名资源在两团队各有准备情况、账号、固定版本和使用位置。 [团队切换和详情](../team-extensions.md) · [各自的账号与授权](../../../../../tests/community/team-access.test.mjs)
- [M04 应用、MCP 和技能](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m04)。从目录导入技能，创建或分享 MCP 应用，由接收团队配置连接并授权员工。隔离执行后端仍有待选事项。 [目录和固定版](../local-skill-import.md) · [应用准备与采用](../custom-mcp-applications.md)
- [M05 制作与导出](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m05)。显式选择可分发的内容后导出，在另一安装接收，原凭据和实际授权留在原部署。外部投稿按原启用条件。 [起草及跨部署接收](../../../integrate-community-backend/verification/resource-authoring.md) · [导出预览及权限](../../../../../tests/community/team-export.test.mjs)
- [M06 扩展及版本](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m06)。按团队查看采用资源和环境上报的状态，另建新版团队后原团队可继续办理旧任务。设置页的原许可回执和另一设备上的撤销可分别核对。实际运行状态回传和对应菜单还待联验。 [环境实际状态](../team-extensions.md) · [另建与模板比较](../team-package-editions.md)
- [M07 公开评价](../../../../../docs/architecture/entrypoints/workbench-migration/market.md#m07)。原组件在桌面与窄屏对照，同一账号确认后才能提交。真实市场关闭该服务时浏览和添加仍可用。公开服务按已定条件后置。 [原组件与启用条件](../market-reviews.md) · [确认、取消及账号切换](../../../../../tests/community/market-reviews.test.mjs)

## 设置

- [S01 首次登录与访客外壳](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s01)。首次设密、登录、刷新和退出均由独立平台处理。关闭 Node 后可继续从原访客页登录。 [原访客界面](../skeleton-pages.md) · [访客菜单和登录的两种视口](../companion-and-guest.md) · [登录及私有访问](../../../../../tests/community/workbench-login.test.mjs)
- [S02 个人设置、外观和快捷键](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s02)。称呼和偏好由本人保存，网页保留主题、字体、语言和关于；编辑快捷键后在浏览器实际触发。 [显示设置与关于](../display-settings.md) · [快捷键与冲突](../workbench-shortcuts.md)
- [S03 模型、预设和用量](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s03)。核对私人助手、员工和平台辅助请求的账号、模型和用量，修改配置后重试仍指向原执行。 [员工实际 DSH 路由](../../../../../tests/community/team-model.test.mjs) · [辅助模型和退避设置](../../../../../tests/community/auxiliary-browser.test.mjs) · [所选 Node 的本地模型清单](../local-model-environments.md)
- [S04 凭据与员工接入](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s04)。保存凭据后读取准备状态，向命名调用方签发及撤销访问，从对应员工和任务检查交付。 [密钥存储与引用清单](../credential-connections.md) · [账号隔离与读取](../../../../../tests/community/team-access.test.mjs) · [调用方入口](../../../../../tests/community/external-employee-browser.test.mjs) · [应用 OAuth 登录、范围与撤销](../../../integrate-community-backend/verification/application-oauth.md)
- [S05 目录、设备与访问](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s05)。明确配对宿主后选取原电脑及目录，取消配对后原入口重新查权。 [Compose 配对宿主](../../../../../tests/community/personal-node-compose.test.mjs) · [本机与容器目录](../../../../../tests/community/conversation-environments-browser.test.mjs)
- [S06 记忆与检索](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s06)。用原消息提炼私人记忆，纠错或撤权后再次检查当前来源，员工仍只读获授的资料。 [记忆与原文](../../../../../tests/community/memory-browser.test.mjs) · [资料检索资格](../retrieval-excerpts.md) · [索引状态与重建](../keyword-index.md) · [检索模型准备界面和首版入口](../retrieval-model-settings.md)
- [S07 组件与扩展](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s07)。设置里区分平台、Node 与引擎是否可用，按原会话下载诊断。完整插件面板沿用已定条件。 [不同环境的组件](../component-status.md) · [断线诊断](../conversation-diagnostics.md)
- [S08 市场分类](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s08)。改分类后仍能找到同一资源，两端编辑出现冲突时保留待保存的内容。 [前后截图和回执](../market-categories.md) · [同版本身份和保存冲突](../../../../../tests/community/market-categories.test.mjs)
- [S09 语音、IM 与设备](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s09)。网页端录音、取消、编辑和失败恢复有实测。原语音设置、硬件、IM 和通话条在两种屏宽做过对照。 [语音范围和模型缺失](../../../../../tests/community/web-voice.test.mjs) · [手机与桌面操作](../../../../../tests/community/web-voice-browser.test.mjs) · [设备及语音设置](../optional-voice-and-device-interfaces.md) · [明确选用 MiniMax 后的网页录音](../minimax-recognition.md) · [IM 渠道绑定](../optional-messaging-settings.md) · [条件通话条和媒体](../voice-call-panel.md)
- [S10 环境权限、轨迹及条件页](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s10)。私人主聊使用所选电脑或容器，侧聊的 DSH 工具集为空，离线诊断只含已同步的执行摘要。员工电脑的预览、放大和返回已核对，桌面接管和完整轨迹面板仍按原条件。 [主聊与侧聊工具](../../../../../tests/community/personal-environment-tools.test.mjs) · [执行摘要](../conversation-diagnostics.md) · [员工电脑预览](../optional-voice-and-device-interfaces.md) · [从档案打开及返回](../employee-device-entries.md) · [浏览器提示与右栏详情](../inspection-views.md) · [DSH 轨迹视图](../trajectory-views.md)

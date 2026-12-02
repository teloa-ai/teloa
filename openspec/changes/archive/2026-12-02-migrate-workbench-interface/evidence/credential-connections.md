# S04 密钥存储与连接引用

在「设置 → 密钥存储」打开一份凭据的「使用位置」，可以看到哪条连接要随这次换钥一起检查。例如共享模型账号出现在清单一次，资源数按当前采用它的员工计算。一个团队直接绑定的应用连接保留自己的归属。撤销后，连接仍在清单内，便于找回和重新配置。[操作说明](../../../../../docs/teams/team-preparation.md) · [团队资源契约](../../2026-12-02-integrate-community-backend/specs/team-resource-provisioning/spec.md#requirement-本人能在更换凭据前核对现有连接)

| Firefox 视口 | 原设置组件                                                           | 平台设置中的连接                                                            |
| ------------ | -------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| 1366 × 900   | [原密钥存储](skeleton-screens/original-credential-store-desktop.png) | [打开使用位置](skeleton-screens/current-credential-connections-desktop.png) |
| 390 × 844    | [原密钥存储](skeleton-screens/original-credential-store-narrow.png)  | [窄屏详情](skeleton-screens/current-credential-connections-narrow.png)      |

基准图来自 `61192a3b` 的 `CredentialStoreSettings.tsx`，以合成的文件密钥状态渲染原组件。新页面沿用设置外壳、保管方式提示和卡片样式。「使用位置」来自 S04 对新平台的要求。两侧截图各自保留实际可操作的界面。[迁移要求](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s04)

Firefox 从正式设置入口查看共享模型、团队应用连接和备用凭据。取消撤销后凭据仍可用，确认撤销并刷新后仍可找到原连接。查询使用真实 PostgreSQL，并检查匿名、员工视角、借用其他凭据的游标及专用语音密钥。通用清单只查询连接名称、归属、类型和直接绑定数。十种产品语言的浏览器都能从设置打开详情。51 个真实账号分两页显示，合计 51 个不同的引用。[浏览器与接口用例](../../../../../tests/community/credential-connections.test.mjs)

最终候选上，连接引用、十种语言与分页、原市场至团队凭据设置三项 Firefox 场景 3/3 通过。另以独立数据库验证了团队凭据的范围、轮换和撤销，以及 MiniMax 专用凭据的选择与取消。[原市场入口回归](../../../../../tests/community/team-market.test.mjs) · [团队凭据](../../../../../tests/community/team-access.test.mjs) · [语音凭据](../../../../../tests/community/minimax-recognition.test.mjs)

2026-11-25，Firefox 直接打开原书签 `#settings?section=teloa-credential-store`，再从凭据行核对使用位置。修复前书签打开通用设置；修复后可从书签打开相应凭据，十种语言也均能从现有短链接打开。原员工调用书签一并实测，两份测试文件共 3 项通过，耗时 77 秒。[员工调用书签及签发回执](../../2026-12-02-integrate-community-backend/verification/external-employee-work.md#原员工调用设置书签)

## 翻页时失去读取权限

Firefox 先以本人身份查看 51 个合成账号中的前 50 个，再让下一页经平台的员工视角校验返回 403。修复前，界面仍显示前 50 个账号的连接信息。修复后，已显示的名称和翻页入口立即清空。以本人身份重新打开后可以重新读取，正常分页仍能看到全部 51 个引用。测试只检查连接信息，不读取密钥值。凭据连接与对话目录在 Ubuntu 共 5/5 通过。[凭据连接用例](../../../../../tests/community/credential-connections.test.mjs)

同次 macOS 串行运行中，对话目录三项和凭据引用一项通过，十种语言分页用例达到 180 秒总时限。本次未在 macOS 取得该项完整通过记录。

## 等待连接清单时的读屏提示

2026-11-29，平台核对凭据的使用位置后，测试暂时扣住 HTTP 响应，在已打开的详情内读取状态提示。旧构建的繁体中文页面显示「正在读取…」。现在工作台的通用读取状态使用已有的十种语言文案。macOS 与独立 Ubuntu 的 Firefox 均在各语言下核对了状态提示，放行响应后能继续读取同一清单。macOS 跑完本文件两项测试，Ubuntu 跑通十种语言的用例。[回执与多语言浏览器测试](../../../../../tests/community/credential-connections.test.mjs)

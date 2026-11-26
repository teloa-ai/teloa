# 从市场目录打开一版，再回到原条目

在基准 `61192a3b` 的工作台和独立平台工作台分别打开官方「销售协作团队」1.0.1。两个视口中，关闭详情抽屉后焦点都回到销售团队卡片。新版沿用原目录、团队卡片、详情抽屉和返回按钮，采用状态由平台按固定版核验。原团队产品页 `61192a3b:packages/client/ui-workbench/src/client/MarketCatalogSection.tsx` · [目录](../../../../packages/teloa/workbench/src/client/MarketDirectoryLayout.tsx) · [版本详情](../../../../packages/teloa/workbench/src/client/MarketPublication.tsx)

| Firefox 视口    | 打开同一版详情                                                                                                           | 关闭抽屉并返回                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 桌面 1366 × 900 | [原版](skeleton-screens/original-market-detail-desktop.png) · [新版](skeleton-screens/current-market-detail-desktop.png) | [原版](skeleton-screens/original-market-return-desktop.png) · [新版](skeleton-screens/current-market-return-desktop.png) |
| 窄屏 390 × 844  | [原版](skeleton-screens/original-market-detail-narrow.png) · [新版](skeleton-screens/current-market-detail-narrow.png)   | [原版](skeleton-screens/original-market-return-narrow.png) · [新版](skeleton-screens/current-market-return-narrow.png)   |

## 版本、权限和导航

- 在 `e75c6d54`，从目录进入正式安全运营包时，地址缺少包标识。刷新后会丢失详情。新版的地址包含来源、包标识和版本。进入单个成员时还带上该资源的固定版引用。把链接交给另一标签页时，仍从当前登录身份可读的目录核对。如果给出的成员不属于该版，会显示该版本不可用。
- 在两个视口分别使用键盘、页面返回和浏览器后退。打开 114 条目录的末行再返回时，实际测量焦点回到原按钮，行的位置差在 4 像素以内。直接打开一条详情链接也可关闭回目录。[浏览器用例](../../../../tests/community/market-directory-navigation.test.mjs)
- 用发行公钥重新验证原始目录的分离签名。目录版本 `2026.10.18.2` 的 114 组标识、版本和摘要逐项相同。修订 6 随发行提供这 114 个版本的许可，以及其中 3 个团队和 3 个看板声明的能力、依赖与权限。“来源与许可”中可核对发布方声明、审核记录和 SHA-256。旧版本能否添加仍按该版的适配记录判断。[目录重建](../../../../scripts/build-market-directory.mjs) · [发行摘要](../../../../team-packages/index.json) · [新旧版本兼容用例](../../../../tests/community/market-compatibility.test.mjs)
- 截图中的销售团队属于可浏览版本，独立工作台禁止添加它。`b0bd19a1` 核对了目录、采用状态与往返导航，清单和适配问答的核对记录见下。

2026-11-25，联跑目录版本、兼容、分类、模板导航、准备回执、条件评价、团队市场和员工聘用的八份测试，12/12 通过，取消和跳过均为零。此次操作没有安装销售团队或使用公开评价服务。

## 从原件核对包里有什么

2026-11-25，使用发行公钥验证官方目录，再按基准发行清单的固定 SHA-256 核对文件树、每个文件的长度与摘要。三个团队和三个看板的标识、版本及条目摘要都与签名目录一致。重建出的展示数据与随发行提供的文件一致。将固定摘要换错，或只改变一个团队清单文件，两次重建均被拒绝。[重建工具](../../../../scripts/build-market-package-contents.mjs) · [随发行提供的展示数据](../../../../team-packages/market-package-contents.json)

在表中两个视口打开同一个「销售协作团队」版本，页面均列出 Outbound、Meeting Prep、Call Follow-up 三位员工与七项技能。点「先问问它适不适合我」，先取消，再点一次并选择追加。原草稿、目录版本与资源数量同时出现在私人助手输入框，数据库中的已发送消息和已添加团队数都没有增加。[浏览器复验](../../../../tests/community/market-directory-navigation.test.mjs)

接口分别核验未登录、错误摘要、已撤下的旧条目、已上架但没有本地清单的新版本，以及清单被修改、损坏或缺失。恢复发行原件后可再次查看。浏览所用的数据只含公开的展示字段，设置页的安装与使用权限另行核对。[平台接口复验](../../../../tests/community/market-compatibility.test.mjs)

顺序联跑市场兼容、目录往返、应用创建与已有草稿的四项社区测试，4/4 通过，跳过和取消均为 0，用时 1 分 43 秒。此前并行运行时 Firefox 有一次在显示首个页面前退出；同一浏览器用例单独及上述联跑均通过。逐页来源核对覆盖 53 行。

## 草稿确认期间撤下市场版本

在两个独立登录的 Firefox 窗口打开「销售协作团队」1.0.1。一个私人助手输入框原有一段草稿，另一个为空。在选择助手或确认追加期间，让本地测试目录发布一份已签名的新索引，撤下这个版本。平台随后按原条目标识、版本和摘要读取内容，返回 404。在 `d2599256` 的原构建上复现了旧资料仍被写入草稿的问题。

工作台现在在写草稿前向平台重读同一版，核对条目、清单和文件树摘要。两个窗口均停在市场详情，提示该版内容暂时不可读。返回原对话，一个窗口保留原句，另一个仍为空。已发送消息数为零，团队清单与操作前相同。另在目录仍有该版本时，验证了等待复核期间取消追加，以及正常追加后回到原对话。[撤下与取消](../../../../tests/community/market-draft-withdrawal.test.mjs) · [正常追加](../../../../tests/community/market-directory-navigation.test.mjs)

2026-11-26，串行运行市场目录导航、版本撤下、适配状态、创建团队应用和资源草稿五个测试文件，5/5 通过，用时 3 分钟，零跳过、零取消。

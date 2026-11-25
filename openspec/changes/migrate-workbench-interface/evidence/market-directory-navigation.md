# 从市场目录打开一版，再回到原条目

在基准 `61192a3b` 的工作台和独立平台工作台分别打开官方「销售协作团队」1.0.1。两个视口中，关闭详情抽屉后焦点都回到销售团队卡片。新版沿用原目录、团队卡片、详情抽屉和返回按钮，采用状态由平台按固定版核验。[原团队产品页](../../../../packages/client/ui-workbench/src/client/MarketCatalogSection.tsx) · [目录](../../../../packages/teloa/workbench/src/client/MarketDirectoryLayout.tsx) · [版本详情](../../../../packages/teloa/workbench/src/client/MarketPublication.tsx)

| Firefox 视口    | 打开同一版详情                                                                                                           | 关闭抽屉并返回                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| 桌面 1366 × 900 | [原版](skeleton-screens/original-market-detail-desktop.png) · [新版](skeleton-screens/current-market-detail-desktop.png) | [原版](skeleton-screens/original-market-return-desktop.png) · [新版](skeleton-screens/current-market-return-desktop.png) |
| 窄屏 390 × 844  | [原版](skeleton-screens/original-market-detail-narrow.png) · [新版](skeleton-screens/current-market-detail-narrow.png)   | [原版](skeleton-screens/original-market-return-narrow.png) · [新版](skeleton-screens/current-market-return-narrow.png)   |

## 版本、权限和导航

- 在 `e75c6d54`，从目录进入正式安全运营包时，地址缺少包标识。刷新后会丢失详情。新版的地址包含来源、包标识和版本。进入单个成员时还带上该资源的固定版引用。把链接交给另一标签页时，仍从当前登录身份可读的目录核对。如果给出的成员不属于该版，会显示该版本不可用。
- 在两个视口分别使用键盘、页面返回和浏览器后退。打开 114 条目录的末行再返回时，实际测量焦点回到原按钮，行的位置差在 4 像素以内。直接打开一条详情链接也可关闭回目录。[浏览器用例](../../../../tests/community/market-directory-navigation.test.mjs)
- 用发行公钥重新验证原始目录的分离签名。目录版本 `2026.10.18.2` 的 114 组标识、版本和摘要逐项相同。修订 6 随发行提供这 114 个版本的许可，以及其中 3 个团队和 3 个看板声明的能力、依赖与权限。“来源与许可”中可核对发布方声明、审核记录和 SHA-256。旧版本能否添加仍按该版的适配记录判断。[目录重建](../../../../scripts/build-market-directory.mjs) · [发行摘要](../../../../team-packages/index.json) · [新旧版本兼容用例](../../../../tests/community/market-compatibility.test.mjs)
- 截图中的销售团队属于可浏览版本，独立工作台禁止添加它。原页从单独的团队清单生成“添加后你会得到”和适配问答。本次核对了签名目录提供的信息，原版清单和问答的展示仍须分别核对。

2026-11-25，联跑目录版本、兼容、分类、模板导航、准备回执、条件评价、团队市场和员工聘用的八份测试，12/12 通过，取消和跳过均为零。此次操作没有安装销售团队或使用公开评价服务。

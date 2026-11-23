# M07 官方目录条目的公开评价界面

首版按 C10 保留原评价面板。正式市场提供已验签的目录和包审核状态。只有平台取得可用的公开评价服务及明确启用的汇总，详情才装配评价面板。官方目录和本地导入都能独立运行。[公开评价决定](../../../../docs/architecture/modules/c10-distribution/official-catalog.md#公开评价) · [M07 验收行](../../../../docs/architecture/entrypoints/workbench-migration/market.md#m07)

## 原界面与新版

`61192a3b` 的 [MarketReviews](../../../../packages/client/ui-workbench/src/client/MarketReviews.tsx) 和样式迁入[独立工作台](../../../../packages/teloa/workbench/src/client/market-reviews/MarketReviews.tsx)。[装配条件](../../../../packages/teloa/workbench/src/client/market-reviews/PublicationReviews.tsx)在没有服务、汇总读取失败或服务关闭时均隐藏该面板。原宿主 RPC 由界面所需的类型接口替代。

两次 Firefox 渲染使用相同的虚构条目、两条评分和同一署名。桌面对照评分分布与账号区，390 像素宽度对照提交前的署名、星级、全文和确认按钮。两组分别用 `cmp` 核对，组件截图逐字节一致。[原版桌面](skeleton-screens/original-market-reviews.png) · [新版桌面](skeleton-screens/current-market-reviews.png) · [原版窄屏](skeleton-screens/original-market-reviews-mobile.png) · [新版窄屏](skeleton-screens/current-market-reviews-mobile.png)

## 验收记录

- 在**正式市场**用真实平台和浏览器打开仅供浏览的官方条目，再用已适配版本准备新团队。市场读取签名目录、返回正确团队，整个过程对公开账号和评价服务的请求数为零。[目录用例](../../../../tests/community/market-compatibility.test.mjs)
- 在**条件面板**用合成服务验证展开前零读取、五星分布、纯文本正文、署名确认、取消关联和连接码取消。确认前换成同名的另一种市场账号，提交与删除的调用次数均为零。重新核对后，合成服务各收到一次提交和删除。浏览器全程阻断对外请求。[面板用例](../../../../tests/community/market-reviews.test.mjs)

验证命令为 `pnpm test:team-preparation`、`pnpm --filter @teloa/workbench typecheck` 和 `pnpm check:workbench-sources --row M07`。公开账号、审核投递及线上评价服务的开通按原决定后置。

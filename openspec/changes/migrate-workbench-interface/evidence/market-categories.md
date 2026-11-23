# 工作空间市场分类与目录筛选

在 S08 恢复原市场分类编辑页，在 M01 接回行业、二级行业和用途筛选。设置从平台读取本人工作空间的修订，目录保留发布方的分类标识。两个浏览器标签页通过工作台现有的共享事件连接收到保存通知。[S08 的范围](../../../../docs/architecture/entrypoints/workbench-migration/settings.md#s08) · [目录筛选](../../../../packages/teloa/workbench/src/client/market-categories/MarketFilterBar.tsx) · [平台写入](../../../../packages/teloa/platform/src/domains/catalog/categories.ts)

## 发行与界面对照

- 用发行公钥和原始索引的分离签名重建 `2026.10.18.2` 快照。114 个条目逐项核对行业、用途及原有的标识、版本和内容摘要。发行目录修订升为 5。分类设置独立持久化，修改后原条目仍能按同一摘要打开。[重建脚本](../../../../scripts/build-market-directory.mjs) · [发行目录](../../../../team-packages/index.json)
- 用基准 `61192a3b` 的实际工作台和新平台，各在空白的 PostgreSQL 安装中打开同一份默认字典。Firefox 桌面为 1366 × 900，窄屏为 390 × 844。用途和行业切换、行顺序、批量选择与编辑按钮沿用原页。新版在页末增加返回原筛选的链接，编辑冲突时显示平台已保存值。[原版桌面](skeleton-screens/original-market-categories-desktop.png) · [新版桌面](skeleton-screens/current-market-categories-desktop.png) · [原版窄屏](skeleton-screens/original-market-categories-narrow.png) · [新版窄屏](skeleton-screens/current-market-categories-narrow.png)

## 实测

- PostgreSQL 中两个并发写请求使用同一修订，只有一个生效。重复已完成的请求返回原修订，修改同一请求号的内容被拒。批次包含非法分类时没有部分写入，访客和员工身份均不能修改本人字典。
- Firefox 中选择用途和行业后打开一个已签名的团队版本，返回后仍是原筛选。同一窗口编辑草稿时，另一端保存了新名称，页面同时显示草稿和已保存值。模拟提交成功后丢失回执，刷新后找回原草稿，重试沿用原请求号，数据库只增加一次修订。
- 停用、恢复、删除和重建同一分类后，另一个标签页中的条目在该用途和「其它」之间即时切换。监听中的目录没有重新请求条目；分类格式错误时草稿仍可修改。返回市场后仍只有选中的那一版，摘要与最初读取一致。

`pnpm test:team-preparation` 的 7 个用例通过，包含分类专项、原市场浏览、版本兼容、条件评价和团队准备。`pnpm --filter @teloa/workbench typecheck` 和 `pnpm check:workbench-sources --row S08` 通过。M01 其他子页面及整个设置组继续按各自行验收。[分类用例](../../../../tests/community/market-categories.test.mjs)

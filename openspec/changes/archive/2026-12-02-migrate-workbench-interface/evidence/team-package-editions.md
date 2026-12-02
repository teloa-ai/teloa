# M06 团队包版本与导入回执

从市场上传一份团队包，打开「准备团队」。已有团队采用过同一来源和标识的包时，页面列出原团队、原版本、本次版本和两份内容摘要。可以另开原团队页面核实，再回到预览确认是否另建。正式入口按 [C10-D03](../../../../../docs/architecture/modules/c10-distribution/file-import-and-sharing.md#首版重复导入c10-d03) 处理。[用户操作](../../../../../docs/teams/team-preparation.md) · [新版核对页面](../../../../../packages/teloa/workbench/src/client/market-preparation/IndustryUpdatePreview.tsx)

## 在团队和任务上核对

用两个版本的虚构设备清点包，在 Firefox 上操作独立工作台、平台和 PostgreSQL。给第一支团队配对测试 Node，绑定员工账号和模型，授予一项应用读取权，并交办一项项目任务。

| 操作                                                   | 实际结果                                                                                                                                             |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 平台建好 1.0 团队后丢弃网页回执，再刷新并重选原包      | 「核对并继续原请求」查回同一团队，浏览器只发出过一次创建请求。                                                                                       |
| 选择 2.0，查看 1.0 原团队与两版摘要                    | 确认按钮等到勾选「保留已有团队，另建团队」后才可用。直接请求整包原地更新返回 400。                                                                   |
| 在请求到达平台前断线，刷新后核对，再重选原包和目标继续 | 首次核对提示尚无回执。重试使用相同请求号和参数。2.0 团队有自己的环境和员工，账号与工具授权待配置。1.0 的员工、授权和在办任务可从原团队按原编号读取。 |
| 预览后，另一个标签页先用该包建队                       | 平台要求重新确认，页面刷新已有团队列表，恢复为未勾选状态。                                                                                           |
| 确认另建并在平台受理后离开市场，再放行迟到的回执       | 从员工名册返回市场，可直接用「核对上次提交」找到原团队。核对时没有再次提交创建请求。                                                                 |

读取回执时，平台按当前工作空间、本人和原请求号查询。未登录返回 401，以员工身份访问返回 403，格式错误和未知请求号分别返回 400、404。[浏览器与接口测试](../../../../../tests/community/team-package-editions.test.mjs)

## 本地包加载前的原界面

2026-11-25，在 1366 × 900 和 390 × 844 的 Firefox 中用基准 `61192a3b` 的 `IndustryLoadForm` 打开「调研助理」合成包。原界面列出加载位置、一个员工和一个技能。点「加载」后，原宿主夹具只收到一次请求，内容号、摘要和选定位置均与预览一致。固定内容、提交与请求参数由原浏览器用例核对。新版的重试、另建和原团队回读见上节。原用例 `61192a3b:packages/client/ui-workbench/tests/market-share-import.browser.test.ts` · [原桌面](skeleton-screens/original-market-load-desktop.png) · [原窄屏](skeleton-screens/original-market-load-narrow.png)

## 十种语言下导入同一份本地包

2026-11-29，修复前，Firefox 在繁体中文市场中找不到「從本機檔案匯入」。原入口只按中文或英文取词。修复后，十种工作台语言均能从窄屏市场打开系统文件选择器，选择同一份安全运营团队包，进入准备页并找到各自语言的确认按钮。葡萄牙语用户在最后一步另填团队名称，确认后页面显示已准备的资源数，平台仅创建一个同名团队。资源标题继续使用包中作者填写的名称。[市场导入用例](../../../../../tests/community/team-market.test.mjs)

macOS 联跑市场目录往返、已安装应用、本地导入与团队导出，8/8 通过，用时 263 秒。独立 Ubuntu arm64 重新构建工作台，复验市场导入及已安装应用，4/4 通过，用时 105 秒。目录撤下、冲突和暂缓采用团队 DSH 插件的已有行为也有对应回归。[目录深链](../../../../../tests/community/market-directory-navigation.test.mjs) · [团队包导出和准备](../../../../../tests/community/team-export.test.mjs)

## 连续选择本地文件

2026-11-29，在 Firefox 中暂停第一份文件的读取，随即选择第二份，等第二份预览已显示再放行第一份。修复前平台先收到第二份、再收到第一份预览请求。现在只有最后选择的文件可发起预览，页面保留它的标题，两份包都没有被自动采用。文件无法读取、JSON 语法损坏、JSON 不符合团队包格式各有说明。法语工作台实测了三类失败，随后从同一入口导入有效文件。macOS 的本地包与市场目录测试 6/6 通过，Ubuntu 独立构建的本地包测试 4/4 通过。[工作台与真实文件选择器](../../../../../tests/community/team-market.test.mjs)

## 员工模板比较界面

从基线 `61192a3b` 迁入员工模板比较及字段差异组件，给原、新组件送入同一份本地员工改动和候选模板。可分别选择保留本地值、采用模板值或取消。更换预览后需重新选择。测试记录组件回调并拦截所有网络请求，操作期间发出的服务请求为零。员工原地更新按 [C2](../../../../../docs/architecture/modules/c2-employees-and-templates.md#模板更新) 暂缓，正式工作台只开放上表的另建入口。[迁入组件](../../../../../packages/teloa/workbench/src/client/market-preparation/IndustryEmployeeUpgradeReview.tsx)

| Firefox 视口 | 原员工比较组件                                                           | 迁入后同一组件                                                          | 正式市场的版本核对                                                       |
| ------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 1280 × 880   | [原组件](skeleton-screens/original-employee-template-review-desktop.png) | [迁入后](skeleton-screens/current-employee-template-review-desktop.png) | [版本和摘要](skeleton-screens/current-team-package-versions-desktop.png) |
| 390 × 844    | [原组件](skeleton-screens/original-employee-template-review-narrow.png)  | [迁入后](skeleton-screens/current-employee-template-review-narrow.png)  | [版本和摘要](skeleton-screens/current-team-package-versions-narrow.png)  |

截图取面板边界。员工比较截图来自单独加载的组件，版本核对截图来自正式导入流程。窄屏另验了字段列宽、选项顺序和横向溢出。

窄屏两张员工比较截图均为 374 × 481，逐像素相同。桌面两张均为 1264 × 428，差异集中在底部按钮区域。执行 `pnpm test:team-preparation` 通过全部 14 项，包含上述两项浏览器用例和已有的市场、技能、扩展及团队绑定回归。

平台与工作台的 TypeScript 检查通过。`pnpm check:workbench-sources --row M06` 核对了五个已打包的入口和两个仅迁入源码的组件。`pnpm check:quality` 通过，`openspec validate --all --strict` 五项通过，九份相关文档中的 431 处相对链接和锚点均可解析。

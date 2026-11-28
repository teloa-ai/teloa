# 从六项主导航打开团队业务页、名册和固定页

2026-11-23。原版工作台基准为 `61192a3b`。团队卡片沿用 `61192a3b:packages/client/ui-workbench/src/client/BusinessHome.tsx` 的状态、成员头像和快捷入口；按员工列用 `61192a3b:packages/client/ui-workbench/src/client/StaffRoster.tsx` 的头像、工作状态、联系动作和窄屏布局。新版通过 [TeamHub](../../../../packages/teloa/workbench/src/client/team-directory/TeamHub.tsx) 读取当前登录人的团队和员工目录。[W01](../../../../docs/architecture/entrypoints/workbench-migration/work.md#w01) · [T03](../../../../docs/architecture/entrypoints/workbench-migration/teams-and-projects.md#t03)

| 操作                   | 验收时核对的对象                                                                                                                                                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 浏览两个同源团队       | 在 PostgreSQL 中分别采用同一份包，只给甲组配置一个来源。两张卡片分别返回一个和零个来源。给同名员工查档案和对话时，团队号与员工号成对匹配。归档甲组后在「已归档」能找回，与乙组分开显示。                                                                                                         |
| 从目录进入原页面再后退 | Firefox 打开六个主入口之一「团队」。点甲组名称进入业务页，点乙组的「查看员工」进入乙组名册。在「按员工列」筛选乙组，打开员工、刷新、返回仍能找回其档案和原条件。启用该员工后点对话按钮，平台会话记录指向乙组的员工号。                                                                           |
| 从两个标签页同时固定   | 一个页面固定甲组看板，另一个固定乙组名册。在禁用 Web Locks 的 Firefox 中，两个标签页都保留两项。刷新后打开固定页仍是原看板、原名册。取消固定同步到另一页。移除示例团队后，已固定的看板在刷新后显示「该固定页已不可用」，按钮禁用且原名消失。浏览器保存的偏好中只有对象引用，访客界面没有固定项。 |
| 目录查询范围           | 未登录读取返回 401。按员工身份读取本人目录返回 403。把团队分页游标用于员工目录返回 400。两页结果合在一起恰好是这两支合成团队。                                                                                                                                                                   |

桌面使用同名的甲乙两个合成团队。390 像素窄屏选择乙组的「告警分析员」。原图取自原组件，新图取自独立工作台。新页面把两种目录放在同一入口，员工的文字对话能打开，实时通话按 D3 已定的启用条件处理。[原版桌面](skeleton-screens/original-team-directory.png) · [新版桌面](skeleton-screens/current-team-directory.png) · [原版窄屏](skeleton-screens/original-team-directory-employees-mobile.png) · [新版窄屏](skeleton-screens/current-team-directory-employees-mobile.png)

`pnpm test:team-directory` 覆盖上述三组接口和浏览器用例。各团队内的工作、授权和业务数据还需分别按各自验收行核对。[目录用例](../../../../tests/community/team-directory.test.mjs) · [固定页](../../../../packages/teloa/workbench/src/client/team-directory/PinnedTeamPages.tsx)

本轮目录专项通过 3 项，业务、市场、资料、导出、项目、搜索及快捷键联合回归通过 16 项。另运行了 `pnpm test:native-installation` 和使用本次构建镜像的 `pnpm test:private-source`。后者从团队目录配置采集，关闭浏览器后取得下一条历史，再次连接时额外采集数为零，业务任务数为零。

## 按员工状态筛选

2026-11-24。团队目录的「按员工列」和选定团队的名册共用原版的「全部」「有待办」「暂停」三项。名册先按团队归属、搜索词和状态筛选，再统计人数和分页。员工名下最近一项未结束的工作可以直接打开。原版状态选择 `61192a3b:packages/client/ui-workbench/src/client/TeamPage.tsx` · 原版待办口径 `61192a3b:packages/client/ui-workbench/src/client/team-roster-counts.ts` · [新版桌面](skeleton-screens/current-roster-filter-desktop.png) · [新版窄屏](skeleton-screens/current-roster-filter-narrow.png)

两个来自不同团队的同名员工参加同一项目。甲有两项待办，乙有一项，接口返回两人。暂停甲后，两种筛选都能找到这位员工。本人依次接手两项，名册先显示剩下的一项，再移出甲。归档乙的团队后，仍可从已归档团队查看乙名下的既有工作。切换团队、状态或视图时，旧翻页游标会被拒绝。

Firefox 从待办链接打开指定任务，返回后保留所选团队和状态。390 像素下可用键盘进入员工档案，返回、刷新及切换团队后仍按选中条件取数。「按员工列」和团队名册、市场准备、员工对话与档案、资料授权及员工记忆的 15 项联合测试均通过。[接口与浏览器用例](../../../../tests/community/team-roster.test.mjs)

## 返回目录时的员工视图切换

在团队员工页打开「导出模板」，将焦点移回页面触发一次团队详情重读。复核「导出模板」、交接规则和同一员工行均各有一处，已打开的模板面板保留展开状态。这三处同屏控件各自绑定团队身份。团队目录四项用例 4/4 通过，用时 132.5 秒。[工作台回归](../../../../tests/community/team-directory.test.mjs)

2026-11-25，Firefox 从某团队的名册返回带搜索词的总目录。延迟真实的团队清单响应，在「按员工列」按下鼠标后送达统计。修正前按钮从纵坐标 143 移到 163；修正后数量出现前后按钮位置相同，松开即可看到原团队的员工，搜索词仍为原值。统计未到达时，读屏器跳过这行空位。原六项导航、窄屏返回、归档与员工筛选及固定团队页面均再次通过。[浏览器用例](../../../../tests/community/team-directory.test.mjs) · [独立检出的全量回归](../../integrate-community-backend/verification/community-suite.md#15d4f427-的完整回归)

## 另一标签页移除正在查看的团队

2026-11-27，在 Firefox 的两个标签页打开同一部署。一页查看示例团队的应用，另一页移除示例。平台已向资源页返回 404，修复前还能看见旧页中的「团队准备」。同一份包创建的正式团队也有同名应用，两者有各自的团队和资源编号。

修复后，原页收到 404 即收起资源和账号操作，团队选择器保留原目标，重试仍查询已移除的团队。显式打开正式团队自己的资源链接后，该团队的配置正常显示。示例团队、已安装扩展、员工名册及员工档案四个测试文件串行运行，7/7 通过，用时 4 分 2 秒。[两页操作及原编号复查](../../../../tests/community/team-example.test.mjs)

## 从团队进入实际参与的协作群

基准 `61192a3b:packages/client/ui-workbench/src/client/BusinessWorkspace.tsx` 的协作群页签按行打开群。新版沿用其列表、名称和说明、最近消息、成员数、发起按钮与窄屏布局。团队员工名册也提供入口。平台复用看板分享时使用的成员归属查询，人数与群详情一致，包含本人。最近消息取实际最后一条消息的时间。没有消息的群显示「—」。[画面组件](../../../../packages/teloa/workbench/src/client/business/BusinessGroups.tsx) · [平台查询](../../../../packages/teloa/platform/src/domains/groups/index.ts) · [使用说明](../../../../docs/teams/group-discussions.md#从团队打开协作群)

| Firefox 视口 | 原版列表                                                    | 登录后的团队页                                             |
| ------------ | ----------------------------------------------------------- | ---------------------------------------------------------- |
| 1366 像素    | [原桌面](skeleton-screens/original-team-groups-desktop.png) | [新桌面](skeleton-screens/current-team-groups-desktop.png) |
| 390 像素     | [原窄屏](skeleton-screens/original-team-groups-narrow.png)  | [新窄屏](skeleton-screens/current-team-groups-narrow.png)  |

2026-11-27，校对组参加了两个同名群，编辑组只参加其中一个。Firefox 在两个视口核对群名和说明，用 Enter 从编辑组打开原群，再返回原团队。校对组的列表请求收到编辑组的真实回执时，页面提示重读；重试后才显示校对组的两个群。校对员工退群后，校对组的页面移除这行，编辑组仍能打开原群。该员工入群前的消息、退群后的消息历史都按其当时的读权核对。

从团队页取消发起，群数量不变。再次打开并勾选一名校对员工后，浏览器按创建回执打开新群。新群只出现在校对组。专项测试通过，用时 19.4 秒。随后在同一构建串行复验协作群、看板分享与团队目录，7/7 通过，用时 129.5 秒。[成员、历史与两种视口](../../../../tests/community/team-group-directory.test.mjs)

从校对组名册用 Enter 打开「协作群」，地址保留该团队编号，页面能找到刚建的群。加入这步后专项复验通过，用时 35.0 秒。

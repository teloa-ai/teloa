# S02 通用设置与关于

2026-11-23，用当前仓库的原工作台和新平台，分别在 Firefox 打开相同语言、主题和尺寸的页面。

| 操作位置                             | 原工作台                                                 | 新工作台                                                |
| ------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------- |
| 通用设置，1320 × 900，简体中文、深色 | [原界面](skeleton-screens/original-display-settings.png) | [新界面](skeleton-screens/current-display-settings.png) |
| 关于，390 × 844，简体中文、深色      | [原界面](skeleton-screens/original-about-mobile.png)     | [新界面](skeleton-screens/current-about-mobile.png)     |

原工作台提供了通用设置的标题、分组导航、称呼、建议开关，以及关于页的标志、版本表、二维码与反馈表单。新界面保留原来的组件与样式，称呼接入部署内的个人资料，其余工作偏好在「个人资料」编辑。关于页显示独立平台的版本。两张桌面图片所示字号来自各自的设置。本机权限提示遵循现行执行环境设计。原设置装配 `61192a3b:packages/client/ui-workbench/src/client/SettingsShell.tsx` · 原关于页 `61192a3b:packages/client/ui-workbench/src/client/AboutSettings.tsx` · [新设置入口](../../../../../packages/teloa/workbench/src/client/TeamSettings.tsx)

DSH 源码取固定提交中的 `packages/client/ui-theme/src/client`、`locale/src/client/LanguageRow.tsx` 和 `ui-primitives/src`。外观选择、字号、字体名、菜单和键盘焦点处理已迁入工作台。平台通过本人会话读取和保存偏好，浏览器可以在 Node 离线时打开两个页面。[固定版本](../../../../../config/dsh-baseline.json) · [迁入的显示组件](../../../../../packages/teloa/workbench/src/client/display) · [平台设置接口](../../../../../packages/teloa/platform/src/domains/profiles/display.ts)

## 实测

- `pnpm test:workbench-display` 覆盖正常保存、旧版本冲突、相同请求重试、无效字号、未登录访问和员工身份拒绝。两个独立 Firefox 会话分别采用浅色和深色系统外观。选定语言后跨设备同步。桌面关闭输入建议后，手机仍可显示，平台模型设置保留原值。
- 保存后丢失回执时，页面重新读取已提交的版本。请求在抵达平台前中断时，页面保留原外观，显示核对入口，再次操作可以保存。
- 已连接的 Node 提供合成 Markdown 回复和手动终端。修改字体后，窗口中的正文、行内代码、代码块和 xterm 各自使用选定字阶。终端仍使用原连接和原进程接收输入、输出标记。
- 通过手机直达链接打开关于页，当前页签可见且内容没有横向溢出。桌面从二维码弹窗按 Escape 回到原按钮。反馈提交在浏览器本地拦截，核对了人工确认、部署版本和回执，未向公共服务投递。

浏览器和数据库用例见[设置联验](../../../../../tests/community/workbench-display.test.mjs)。快捷键和其他设置栏目的覆盖范围分别在[逐页清单](../../../../../docs/architecture/entrypoints/workbench-migration/settings.md)登记。

相邻五项回归覆盖本人资料、市场准备、助手建议、六标签页与手动终端、独立平台发行包登录。登录回归原先假设每个包都从 `lib/` 交付，遇到直接发行 `index.mjs` 的 SDK 时复制失败。改为读取各包的发行清单后，五项全部通过。[独立打包与登录用例](../../../../../tests/community/workbench-login.test.mjs)

## 检查页面实际使用的文案

2026-11-25，从 Vite 构建输入逐个核对页面直接调用翻译服务的固定词条，包括按条件选择的两段文字。首次检查发现 10 处调用使用了词典中缺失的 5 个名称，涉及名册等列表的「加载更多」、自动化目录标题、空任务列表、计划详情中的任务模板和跨团队交接的撤回状态。修正后，构建实际使用的 2,023 个不同固定词条均能在词典中找到。[词条复核](../../../../../tests/community/workbench-message-keys.test.mjs)

在 Firefox 中从团队进入计划目录，一级标题显示「自动化」。目录操作、员工档案、跨团队交接和词条复核共 4/4 通过，耗时 56.3 秒。按运行数据拼接的词条继续由对应的页面用例覆盖。[任务与计划目录](../../../../../tests/community/work-directory.test.mjs) · [员工档案](../../../../../tests/community/employee-activity.test.mjs) · [跨团队交接](../../../../../tests/community/team-handoffs-browser.test.mjs)

2026-11-26，`250bbbc9` 的整套回归发现任务详情缺少通用的「状态未知」。移到对话、需要你和任务详情共用的回执组件后，同一个缺失词条藏在空值合并表达式中。扩展检查到这类后备值后，当前构建再次报出了具体位置。补上十种界面的通用文案后，2,184 个不同的固定词条检查通过，简体中文和法语的实际翻译分别为「状态未知」与「État inconnu」。[实际构建与词典核对](../../../../../tests/community/workbench-message-keys.test.mjs)

## 切回工作台时个人设置还在读取

2026-11-28，在 Ubuntu 用 Firefox 扣住平台已处理的个人资料和显示设置响应，连续两次把工作台切回前台，并以待办数接口确认两次刷新均已发生。原实现中，第一份设置响应尚未送达，浏览器就对同一设置又发起了请求。第一次修正单跑通过，在与其他设置用例联跑时仍重现了重复读取。

现在同一登录会话、同一设置只保留一个在途读取。切回前台时先让当前读取完成，再核对这段时间内的变化。另一设备保存新设置时仍会触发更新。测试核对了两项设置各只有一个在途请求，保存深色主题后原页面显示新值。Ubuntu 连续三次通过，macOS 单跑一次通过。Ubuntu 再联跑个人资料、显示设置、市场分类和 CLI 程序许可四份文件，9/9 通过，用时 188.4 秒。[工作台与真实平台用例](../../../../../tests/community/workbench-display.test.mjs)

## 浏览器主题色

基准 `61192a3b:packages/client/ui-workbench/src/client/theme-presenter.ts` 会为浏览器写入当前背景色。2026-11-30，在新版桌面 Firefox 读到工作台背景为 `rgb(251, 250, 247)`，文档头部却没有 `theme-color`。现在独立工作台从自己的主题色板设置这项元数据。窄屏环境从系统深色切到浅色、再切回深色，桌面用户手动选深色后，页面始终只有一个工作台主题色，颜色与当前背景一致。[设置与切换用例](../../../../../tests/community/workbench-display.test.mjs)

同一基准中的 `packages/client/ui-workbench/src/brand/teloa-mark.svg` 共 329 字节，与当前构建的 HTML 图标入口实际指向的 SVG 逐字节相同。[图标入口](../../../../../packages/teloa/workbench/index.html)

`node --test tests/community/workbench-display.test.mjs` 在 Ubuntu 和显式使用 IPv4 的本机测试环境各通过 5/5，无跳过。此前本机一次启动遇到测试数据库连接重置，另一次出现外观用例超时。验证覆盖浏览器收到的元数据；各浏览器及操作系统对地址栏的绘制由客户端决定。

## 直接核对设置读取的完成

2026-12-01，`d23a687b` 的 macOS 整轮第 480 项等待待办计数响应超时。冻结候选原用例单独复跑通过，用时 22.9 秒。改进后的用例在待办数响应暂扣时两次切回前台，直接核对显示设置和个人资料各只有一个在途读取。放行后检查这两次原始请求已收到完整响应，再保存一版深色设置并确认原页面接到新修订。改动仅在测试。macOS 和独立 Ubuntu 的整份显示设置回归各通过 5/5，零跳过，分别用时 60.4 秒和 214.3 秒。[显示设置回归](../../../../../tests/community/workbench-display.test.mjs)

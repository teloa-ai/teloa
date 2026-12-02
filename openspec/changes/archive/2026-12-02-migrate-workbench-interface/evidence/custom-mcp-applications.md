# M04 创建远程 MCP 应用并分享定义

团队目录中的 CLI 和本地 stdio 应用可从原程序面板核对固定版本与依赖锁。[本地程序预览与跨部署核对](../../2026-12-02-integrate-community-backend/verification/managed-application-programs.md)

对照基线 `61192a3b` 的 `MarketResourceCreator.tsx`、`CreateEntry.tsx` 和 `MarketTemplateCreator.tsx`，从原市场「创建应用」打开抽屉，在相同 Firefox 视口填写同一句合成设备备注说明。独立工作台保留创建说明、继续、草稿目录、刷新和制作模板入口。连接设置接入平台的团队实例。[创建入口](../../../../../packages/teloa/workbench/src/client/applications/CustomMcpAppEntry.tsx) · [用户操作](../../../../../docs/teams/custom-mcp-applications.md)

| Firefox 视口    | 原工作台                                                    | 独立工作台                                                 |
| --------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| 桌面 1280 × 880 | [原创建抽屉](skeleton-screens/original-mcp-app-desktop.png) | [新创建抽屉](skeleton-screens/current-mcp-app-desktop.png) |
| 窄屏 390 × 844  | [原创建抽屉](skeleton-screens/original-mcp-app-narrow.png)  | [新创建抽屉](skeleton-screens/current-mcp-app-narrow.png)  |

桌面抽屉宽 520 像素，窄屏铺满 390 像素。对照图中输入框、继续按钮、刷新图标、草稿空态与底部整行按钮位置一致；文字渲染有细微差异。

## 操作与回执

- 在原主聊先写一段文字，再从市场准备说明。取消追加保留两段草稿，明确追加后主聊显示两段文字，已发送消息数为零。模板页另存自己的说明，同样由用户决定发送时机。
- 给团队甲预览一份新定义后取消，数据库未创建对应资源。确认采用后只有甲获得该版本。保存连接前没有远程请求，点「测试连接」后通过甲的配对 Node 取得两项工具，员工授权仍为空。
- 一页核对断开影响时，另一页给员工新增一个工具授权。前一页收到更新，要求重新核对；直接提交旧摘要返回 409。重新确认后收回授权并清空工具清单。重连原地址后，员工仍需重新授权。同号重试取回同一个连接，改参数返回 409。
- 实际下载应用模板，再从同一文件给乙团队添加单项资源。两团队取得不同实例号和相同版本定义。文件中均无甲的目标地址、凭据编号、密钥和连接编号。乙的连接、清单与授权为空。以甲的连接给乙绑定返回 403。
- 分别保存一个应用草稿、一个其他类型草稿及一个未写完的 JSON。创建入口只列相应的草稿，模板页能切换其他类别。查看固定版分享预览后，在另一端修改草稿，下载的字节仍是刚核对的一版。放弃新稿后可在历史目录找到它。

以上操作使用真实平台、PostgreSQL、配对 Node、合成 MCP 服务和 Firefox。程序安装、独立扩展及其他 M04 操作继续在对应任务验收。[浏览器和接口回归](../../../../../tests/community/custom-mcp-applications.test.mjs) · [已授权业务写入与只读回查](../../2026-12-02-integrate-community-backend/verification/remote-mcp-actions.md)

2026-11-23，`pnpm test:team-preparation` 通过 11 项。草稿、浏览器、普通业务动作和远程 MCP 业务动作的相邻回归通过 6 项。再次单独执行创建入口用例通过，目标服务记录的 `tools/call` 为零。平台、协议和工作台类型检查通过，源码清册定位到 M04 的 8 个入口文件和 M05 的 3 个入口文件。

## 草稿列表加载期间切换到模板

2026-11-25，Firefox 验证在「制作可分享的应用模板」上按下鼠标后，四份真实草稿的响应到达，按钮移出原来的点击位置。原实现松开鼠标后仍停在创建说明。工作台现按这一次按下的控件和位置完成切换，主动移出后松开可取消，也能用键盘打开手动定义。选择模板期间，草稿数量保持四份。

独立全套回归曾在这一步等待「手动填写应用定义」超时。同一提交单独重跑通过。本次用例在实际响应到达前按下、到达后松开，能稳定重现相同现象。原全套日志未记录那一次点击的坐标。修正后，导航、团队采用与连接授权、资源草稿三项 Firefox 用例联跑通过，耗时 35 秒。[按住按钮的回归用例](../../../../../tests/community/market-template-navigation.test.mjs) · [应用创建与采用](../../../../../tests/community/custom-mcp-applications.test.mjs) · [资源草稿](../../../../../tests/community/resource-drafts-browser.test.mjs)

## 连接清单刷新时重新打开设置

2026-11-25，在已确认断开连接的团队详情，将工具清单的真实刷新响应暂时留在浏览器。按下「设置连接」时仍可见原来的两项工具，响应到达后两项工具移除，按钮也离开了按下坐标。鼠标保持不动再松开，原实现未打开设置。在同一条件下修正后，能重新选择原连接，先前撤销的员工工具授权仍为空。Firefox 跑通该流程及后续的跨团队采用，用时 24 秒。[实际操作与回执](../../../../../tests/community/custom-mcp-applications.test.mjs) · [连接详情](../../../../../packages/teloa/workbench/src/client/applications/McpConnectionView.tsx)

## 编写模板说明时载入其他模板

2026-11-30，macOS 的 `6a3efd5c` 整轮在等待「追加到原草稿」时超时。同一冻结构建直接重跑通过，原失败未记录鼠标坐标。随后在 Firefox 暂缓其他模板的真实目录响应，按下「继续」后放行响应，按钮随目录移出原位置。松开后重现了超时。

模板说明表单沿用已有的按压处理，按下和松开之间目录刷新也能完成原操作。测试核对「继续」只请求一次本人会话，明确追加后，模板说明在原会话草稿中只出现一次，已发送消息仍为零。[应用创建回归](../../../../../tests/community/custom-mcp-applications.test.mjs)

macOS 与独立 Ubuntu arm64 重建工作台并通过类型检查，串行运行 `custom-mcp-applications`、`draft-file-sharing`、`market-template-navigation` 和 `resource-drafts-browser`，各通过 6/6，零跳过。Ubuntu 初次联跑期间临时盘耗尽，有两项未能初始化测试库。释放该虚拟机的闲置 Docker 构建缓存后重跑通过。

## 从团队准备核对连接变更

2026-11-28，Firefox 打开远程 MCP 应用的团队资源，通过「设置连接 · MCP」进入同一团队的应用详情。团队页没有直接改绑的下拉框。断开预览中可见原员工授权，取消后平台仍有原连接和一条授权。重新核对并确认后，连接、工具清单和旧授权均已清空。此后重新选择原连接时，已撤销的授权未恢复。最终用例从团队资源书签进入，耗时 55 秒。调试期间，一次从详情返回团队资源时等待标题超时，另一次运行达到整项时限。[双入口回归](../../../../../tests/community/custom-mcp-applications.test.mjs)

### 重试读取凭据与已有连接

2026-11-30，从团队设置进入 MCP 应用，在凭据清单返回 HTTP 503 时填入连接地址。修复前有错误提示，键盘找不到重试按钮。修复后原地重试，地址保留，甲的凭据可选。切换到已有连接后处理另一次 HTTP 503，重试取得甲的原账号编号。切回新建，已填地址仍在，平台未保存新连接。[浏览器回归](../../../../../tests/community/custom-mcp-applications.test.mjs)

macOS 和独立 Ubuntu arm64 重建工作台后，串行复验 `custom-mcp-applications.test.mjs` 和 `team-application-skill-directory.test.mjs`，分别通过 2/2，用时 45.1 秒和 32.5 秒。

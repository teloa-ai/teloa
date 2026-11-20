# Verification

2026-11-20，基线 `99a6323b`。核验 D1-D05 的浏览器前提、正式契约和文档引用。重构工作台的端到端验收留在 D1 专题。

## 浏览器实测

在本机用 Node 的 HTTP/1.1 服务和 Playwright 驱动 Chrome 158.0.8127.36，执行独立实验 `node probe.cjs`，退出码 0。事件和请求均使用本次实验数据。

| 条件                                                             | 观测                                                                                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 三个同源的 localhost 标签页，每页建立两条 EventSource            | 服务端观测到六条活跃 SSE。随后从第三页发出普通 GET，1.1 秒观察窗口内服务端未收到请求。主动关闭第一页的一条 SSE 后，原请求到达并成功返回。 |
| 同样三个标签页，指定一页持有一条 SSE，通过 BroadcastChannel 转发 | 服务端只观测到一条 SSE。两个不同对话的更新及一条待办变化均送达三个标签页。连接保持期间发出的普通 GET 成功返回。                           |
| 普通 HTTP 域名映射到本机回环地址                                 | Chrome 报告非安全上下文，支持 BroadcastChannel，未提供 Web Locks。                                                                        |

浏览器连接限制和事件编号语义分别与 [MDN EventSource](https://developer.mozilla.org/en-US/docs/Web/API/EventSource) 及 [HTML SSE 标准](https://html.spec.whatwg.org/multipage/server-sent-events.html#the-last-event-id-header) 相符。实验指定了持有者，自动接手、权限变化和后端补读由未来工作台集成测试验证。

## 仓库检查

- `rg` 核对基线 D1 的逐对话 SSE、B5 的实时刷新以及工作台对 DSH 前端会话组件的依赖。基线 B5 未指定单独的待办 SSE 路由。
- `python3 check_contract.py` 通过七组检查，覆盖新旧入口、按登录归属的订阅、跨页共享、游标与撤权、HTTP 刷新及 B5 和时序图的一致性。
- `python3 check_links.py` 检查 161 份现行文档及本次变更引用，英文命名、导航可达性、相对路径和章节锚点均通过。
- `node render.cjs` 用本机 Chrome 和 Mermaid 在明暗主题各渲染 20 张架构图，包括两张网页对话时序图，全部成功。
- `openspec validate multiplex-workbench-events --strict`、`openspec validate --all --strict`、`pnpm check:quality --base 99a6323b` 和 `git diff --check` 均通过。本轮仅交付文档，未运行产品测试。

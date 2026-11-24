# 对话快捷键和任务详情回归

2026-11-24。在提交 `42b10b16` 上运行社区版 107 份常规测试文件，173 项中 164 项通过、8 项失败、1 项跳过。跳过的 Android Chrome 语音用例随后在 Android 15 模拟器独立通过。两种安装另行使用同一源码验证，本机 pnpm 和 Compose 均报告业务库版本 76、Node 日志库版本 3 和同一份工作台首页摘要。Compose 断网首次使用和配对宿主机均通过。[安装核对](../../../../tests/community/release-versions.mjs) · [断网示例](../../../../tests/community/example/release.mjs)

| 用户操作                                       | 复现与修正                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 在对话里新建、改名或归档                       | 收起「更多」后，浏览器仍保留菜单元素。工作台现在只把可见菜单和弹窗交给键盘处理。选中消息后，即使会话管理版本稍后才返回，快捷键仍处理原先选中的对话。验证时实际扣留版本响应，在按键之后才放行。[快捷键](../../../../tests/community/workbench-shortcuts.test.mjs) · [改名与归档](../../../../tests/community/conversation-management.test.mjs) |
| 从已验收报告返回外部任务                       | 外部任务和跨团队交接两个区块用了相同的 React 键。返回详情时会留下多套操作入口。现在由任务详情管理切换任务时的重置，复验只有一套原任务入口，丢失续办回执时仍只产生一轮工作。[外部任务](../../../../tests/community/external-employee-browser.test.mjs)                                                                                         |
| 打开员工有权读取的同名资料，在窄屏首页办理待办 | 资料验收等待可操作的链接并核对资料号与版本。首页验收在视口切换后通过可见按钮办理待办。两项都从页面走到实际目标。[员工资料](../../../../tests/community/employee-material-browser.test.mjs) · [首页](../../../../tests/community/work-home.test.mjs)                                                                                           |

在独立检出中构建工作台，使用 Firefox、PostgreSQL、Temporal 和本地测试 Node。运行 `node --test --test-concurrency=2 tests/community/{conversation-management,workbench-shortcuts,conversation-directory,remote-mcp-actions,employee-material-browser,external-employee-browser,dialogue-folders,work-home,interactive-terminal-browser}.test.mjs`，9 份文件的 16 项均通过，覆盖上述 8 个失败场景。

## 同一提交的整组复验

在 `c349ce47` 上用 `node --test --test-concurrency=2` 运行上述 107 份常规文件。173 项全部通过，包含 Android 15 上 Chrome 的真实录音操作，跳过 0 项，耗时 12 分 10 秒。Android 输入使用本地合成语音样本。

使用同一提交构建平台、Node 和 Worker 镜像，分别从空数据安装 pnpm 和 Compose。两个入口实际返回相同的工作台资源摘要 `a8f2da85bf1f`，业务库版本 76、Node 日志库版本 3 和 Temporal Server 1.32.2。配对宿主机后可以手动选择和解除配对。断网时示例团队显示 3 条虚构记录，从正式包新建的团队有 0 条记录和 0 项绑定。浏览器向外发出的请求为 0。[原生安装](../../../../tests/community/native-installation.test.mjs) · [配对宿主机](../../../../tests/community/personal-node-compose.test.mjs) · [断网安装](../../../../tests/community/example/release.mjs)

搜索页另做了一次故障恢复核对。原测试只让第一条搜索请求失败，后台刷新可能先恢复结果，导致「重试」按钮在用户点击前消失。现在测试端保持服务不可用，直到 Firefox 实际点击「重试」，随后从平台读取真实结果。单独运行搜索测试 4 项全部通过。[搜索恢复](../../../../tests/community/workspace-search.test.mjs)

# C05 源码预览与侧聊选段

从同一对话的文件树打开 TypeScript 文件，工作台按扩展名选用固定版 DSH 的代码预览组件，显示语言、行号和复制按钮。「打开方式」和换行选项随打开的文件标签保存。Markdown 可以切换排版、代码和纯文本三种视图。[文件浏览说明](../../../../../docs/teams/environment-files.md) · [文件树与环境切换](environment-file-tree.md)

## 对照原界面

用 `dsh-v0.2.1-rc.2` 的 `CodeBody`、`CodeBlock` 和语法主题加载同一个四行示例。左右两份截图分别来自固定版组件和登录后的独立工作台。桌面取景 438 × 150，窄屏 389 × 150。工作台工具栏沿用工作台所选主题的底色。[固定版来源](../../../../../docs/architecture/entrypoints/workbench-migration/dsh-sources.md)

| 视口            | 原代码预览                                                     | 所选 Node 的文件                                                |
| --------------- | -------------------------------------------------------------- | --------------------------------------------------------------- |
| 桌面 1366 × 900 | [原界面](skeleton-screens/original-source-preview-desktop.png) | [当前界面](skeleton-screens/current-source-preview-desktop.png) |
| 窄屏 390 × 844  | [原界面](skeleton-screens/original-source-preview-narrow.png)  | [当前界面](skeleton-screens/current-source-preview-narrow.png)  |

## 实际操作

- Firefox 读取 Node 上的文件，在明暗主题下核对关键字的实际颜色。切到纯文本、回到文件树、重新打开原标签后，查看方式及换行选择仍在。另一个 Node 的同名 Markdown 文件可以独立选择查看方式。
- 复制整段源码与原文相等，包括 CRLF 和最后一个换行。形似 HTML 的字符串以源码显示。
- 在两行相同的中文和表情中选择第二处，侧聊原文框选中相同的文字。平台保存的是第二处在原始文件中的 UTF-8 字节偏移。[Firefox 源码预览用例](../../../../../tests/community/working-source-preview.test.mjs)

工作台构建、类型检查和页面来源检查通过。文件预览与传输、侧聊、显示设置和执行轨迹合并运行 10 个测试文件，20/20 通过，取消和跳过均为 0。这组证据覆盖源码和文本查看方式。

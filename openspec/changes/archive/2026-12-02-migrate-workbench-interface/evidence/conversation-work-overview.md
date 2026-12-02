# 对话右栏的工作概览

在宽屏的原对话标题栏打开「工作概览」，可查看从这段对话交办的任务、关联的持续计划、报告版本和执行交付的文件。任务自己的对话也能打开同一份成果。窗口变窄时概览收起，用户仍可从原入口打开文件浏览器和终端。

| 核对对象        | 来源与实测                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 成果卡外观      | 从基线 `61192a3b` 迁入 `WorkArtifactCard.tsx` 和概览样式。在同一主题、同一份数据和 400 像素面板中，成果区宽 368 像素，预览按钮宽 329 像素，两张 PNG 的 SHA-256 相同。[原版](skeleton-screens/original-conversation-work-results.png) · [迁入版](skeleton-screens/current-conversation-work-results.png)                                                              |
| 任务和固定版本  | 同一对话交办了三项任务。一项由本人接手，第一版退回、第二版验收。团队 Node 离线后，在工作台右栏分别打开两版，核对报告号和正文。下载第一版得到对应 Markdown。无关对话的两份报告列表均为空，跨对话使用分页游标会被拒绝。[实际右栏](skeleton-screens/current-conversation-work-overview.png) · [操作断言](../../../../../tests/community/conversation-overview.test.mjs) |
| Node 交付的文件 | 文件分块收齐且通过摘要核对后，平台等执行确认交付才把它列入工作成果。断开 Node 后，从右栏打开同一份二进制文件并下载，逐字节比对。作为内部事件载体的文件在这一入口不可见。[协议断线核对](../../../../../tests/community/file-transfer.test.mjs) · [右栏下载](../../../../../tests/community/artifact-publications-browser.test.mjs)                                    |
| 资料来源        | 展开「资料来源」可查看原回复实际使用的版本。两份同名资料按资料号区分，一份资料的多个片段归入同一版本。点击后回到原回复，并按当前授权读取当时的片段。取消检索授权及撤销读取权限后复查目录和原引用。[分页、原文和撤权](../../../../../tests/community/dialogue-material-sources.test.mjs)                                                                              |

平台按对话归属和已经保存的任务、执行与消息关系取数。工作台按报告号、任务号与版本读取所选报告，文件按交付号读取。计划可跳转到计划详情；桌面概览中的任务在原对话旁打开。原消息上的持续计划卡和引擎后台工作按各自来源核对。[平台查询](../../../../../packages/teloa/platform/src/domains/work-directory/conversation-overview.ts) · [任务右栏实测](inspection-views.md#在原对话核对任务)

2026-11-24，运行 `node --test --test-concurrency=1` 核验两组场景。第一组覆盖 `conversation-overview`、`dialogue-material-sources`、`file-transfer` 和 `record-delivery`，5 项全部通过。第二组覆盖 `dialogue-assignments`、`interactive-terminal-browser`、`side-chats-browser` 和 `working-files-browser`，5 项全部通过。最后一次调整引用分页后，重新核验了两项资料引用测试。

在不安装 DSH 和模型账号的发行包协议检查中，原用例因引入 Playwright 无法载入。现由协议组验证上传、中断、补传与登记，Firefox 用另一条真实配对连接再次传入固定二进制内容。Node 断开后，在原对话打开工作概览，逐字节核对下载的同一附件。独立协议测试 5/5 通过，两个成果发布浏览器用例 2/2 通过，均无跳过。

## 页面就绪后再核对成果

2026-12-01，Ubuntu 的 `5cd18a31` 整轮在第 65 项等待页面 `load` 超时，尚未开始成果断言。用例改为导航提交后等待工作台和原对话操作入口，继续按原步骤核对离线 Node 下的原报告和退回版本。`node --test --test-concurrency=1 --test-reporter=tap` 单独重跑该用例，macOS 和独立 Ubuntu arm64 各通过 1/1，用时 22.7 秒和 22.6 秒，均无失败或跳过。[用例](../../../../../tests/community/conversation-overview.test.mjs)

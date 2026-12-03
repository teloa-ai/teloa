# 首页与会话统计验证

## 点击到数据显示

基线为 `38c1eb83`。在同一台 Mac 上分别构建基线与修复版本，使用 Firefox、测试平台、真实 DSH 0.2.2-rc.5 Node 和回送固定用量的本地模型。每个版本各准备两段不同的私人对话并各完成一轮。在首页「继续工作」点击同一段非主聊对话，从点击前计时，到浏览器绘制含「1 轮」的会话统计按钮为止。每次返回首页再点击，分别记录请求数。

| 次数   | 基线耗时 | 修复后耗时 | 基线统计请求 | 修复后统计请求 |
| ------ | -------- | ---------- | ------------ | -------------- |
| 首次   | 3990 ms  | 546 ms     | 5            | 1              |
| 第二次 | 1110 ms  | 352 ms     | 1            | 1              |
| 第三次 | 1289 ms  | 348 ms     | 1            | 1              |

三次中位数从 1289 ms 降到 352 ms。基线每次返回首页都能找到会话统计按钮，修复版本每次返回的数量为零。测量涵盖前端、平台及默认 Node 的原生读取，样本仅代表本地环境。

## 操作与数据

- Firefox 在独立对话保留草稿，延迟主聊解析后返回首页。分开检查主聊解析前后的输入框、首页的消息历史和统计请求，以及从首页发送后落入的会话。返回原对话能找回原草稿。
- 在确实产生下一条建议的主聊与首页之间切换。进入首页时输入框回到首页提示，重新打开主聊后可以继续使用原建议。
- 真实 DSH 会话核对轮次、步数、Token 分项、耗时与上下文组成。在同一份日志上加载自定义配置，验证自定义插件实际运行且读数与默认配置相同。完整上下文按需读取。延迟空会话的统计响应，再切换回有一轮历史的会话，确认只请求一次且迟到响应不会清空当前值。
- 平台输入状态覆盖空主聊、有消息的主聊、失败输入的标识、缺少身份、员工视角及不可访问的会话。默认消息历史、发送和继续工作保留各自的读取与权限检查。

## 命令与结果

- `pnpm build:community-native` 和 `pnpm --filter @teloa/workbench typecheck` 通过。构建基线和修复版本均使用固定的 DSH 版本。
- `node --test --test-concurrency=1 tests/community/{auxiliary-browser,composer-inspection,work-home,conversation-management,dsh-continuation,session-continuation}.test.mjs` 首轮 14/16 通过。待办导航和归档菜单两项 Firefox 等待超时。
- `node --test --test-concurrency=1 tests/community/{resource-recovery-live,conversation-receipt-review}.test.mjs` 首轮 2/3 通过。另一个同文请求的用例在 Firefox 打开页面时超时。
- 对上述三个超时用例使用 `--test-name-pattern='original home opens real work|Firefox opens and restores archived|another request with the same text'` 串行重跑，3/3 通过。19 个不同的相关用例均有通过记录。
- `pnpm check:quality`、`git diff --check` 和活动变更的 OpenSpec 严格校验通过。归档后，`openspec validate --all --strict` 校验 13 项规范，全部通过。本轮涵盖本地构建和测试，线上耗时未测。

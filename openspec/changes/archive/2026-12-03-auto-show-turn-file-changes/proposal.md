# Proposal

## Why

私人主聊要求用户在发送前预测这一轮是否要看差异。用户确认采用 DSH 的做法，等实际产生文件改动再在回复中提供审阅入口。

## What Changes

- 兼容的私人执行节点自动采集标准主聊的本轮工作树差异。
- 回复正文后显示可用的文件摘要，选择某一文件即可查看对应轮次的逐行对照。

## Capabilities

### Modified Capabilities

- `assistant-conversation-execution` 增加按实际改动显示审阅卡片的要求。

## Impact

涉及工作台、平台派发与请求回执、Node 暂存及用户说明。沿用 A2「本轮文件差异」的可见范围及本地暂存期限，保留旧浏览器的请求重试语义。

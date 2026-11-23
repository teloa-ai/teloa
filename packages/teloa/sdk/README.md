# Teloa 员工 SDK

在工作台「设置 → 员工对外调用」选择允许调用的员工和版本，设置有效期、并发数、允许的操作与交付方式。创建后把一次性 API Key 保存到调用系统的服务端。配置回调的系统还会收到一个签名密钥。两把密钥可以在同一入口轮换。页面关闭后可以找回调用方的配置，密钥只在签发时显示。

## 派活与补取

```ts
import { TeloaClient } from '@teloa/sdk'

const client = new TeloaClient({ baseUrl, apiKey })
const { items } = await client.listEmployees()
const employee = items.find((item) => item.state === 'active')
if (!employee) throw new Error('先在工作台授权并启用一名员工')

// 调用系统先持久保存 requestId 和本次输入，回包丢失时可原样重试。
const work = await client.startWork(
  { employeeId: employee.id, input: '核对本周合成订单的数量。' },
  { requestId },
)
const current = await client.getWork(work.id)
if (current.resultVersion !== null) {
  const result = await client.getResult(work.id, { version: current.resultVersion })
  console.log(result.version, result.text)
}
```

受理返回 HTTP 202。相同调用方使用同一请求号和输入重试可取得原受理回执。改参返回 409。本人授予的员工范围、读取、执行、取消、并发数及工作空间额度分别生效。调用方只能领取自己创建的工作。网页本人登录和调用方密钥各有自己的入口。

| 工作所处的阶段 | SDK 状态与接收方操作 |
| --- | --- |
| 初次受理、执行或等待 | `queued`、`running`、`waiting`。保存工作号并查询进度。办理工具批准、恢复和预算使用工作台。 |
| 员工已提交，需本人验收 | `awaiting-review`。按 `resultVersion` 读取之前已交付的版本。首轮尚无交付时该字段为 `null`。 |
| 新版被退回 | 任务回到办理状态。指定未交付版本返回 404，前次已交付的正文与摘要保持可取。 |
| 本轮已交付 | `succeeded`。直接交付的结果带 `review: "unreviewed"`，经本人验收的结果带 `review: "accepted"`。 |
| 调用方要求停止 | `cancel_requested` 等待在途执行回执，`cancelled` 表示已确认停止。 |

本轮关闭后，`continueWork(work.id, { expectedVersion: current.version, input }, { requestId })` 在原工作号下创建新一轮任务。工作台在原任务详情提供相同的续办入口。工作版本 `version` 用于检查状态是否已变化，`resultVersion` 用于领取已开放的报告。查询 `listEvents(work.id, {after})` 从上次处理成功的游标补读，处理一页后保存 `nextCursor`。

## 状态回调

本人可在创建调用方时指定 HTTPS 接收地址，本机回环可用 HTTP。接收端用原始请求正文验签，再按事件 ID 去重。通知中只有工作号、轮次、状态和版本。报告正文始终按结果版本领取。

```ts
import { verifyWebhook } from '@teloa/sdk'

const valid = await verifyWebhook({
  body: rawBody,
  secret: signingSecret,
  timestamp: headers.get('teloa-webhook-timestamp'),
  signature: headers.get('teloa-webhook-signature'),
})
```

签名覆盖时间戳和原始正文，默认接受五分钟内的通知。接收端保存 `teloa-webhook-id`。投递失败最多自动尝试五次，耗尽后本人可在「投递记录」重投。重投沿用原事件号和正文，使用当前时间与签名密钥。HTTP 请求不跟随重定向。

HTTP 接口和 MCP 工具都使用同一套调用方授权。部署的 OpenAPI 位于 `/api/v1/openapi.json`。MCP 入口为 `/mcp`，使用带调用方 Bearer 密钥的无状态 Streamable HTTP。接口字段及状态见[包内 OpenAPI](openapi.json)。

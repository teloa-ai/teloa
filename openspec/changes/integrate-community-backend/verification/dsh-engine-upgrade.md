# R07 · 在同一平台上更换 DSH

检验 [A1 的升级约定](../../../../docs/architecture/foundation/a1-platform-host.md#如何验收一次-dsh-升级)。这次只更换 Node 使用的 DSH 依赖。两个版本连接同一个已登录的平台进程，共用原配对、Node 日志和原生会话目录。工作台 HTML 与实际返回的 JavaScript 入口按顺序计算 SHA-256。

| Node 适配器                     | 实际报告的 DSH | 同一工作台的摘要                                                   |
| ------------------------------- | -------------- | ------------------------------------------------------------------ |
| `@teloa/node-dsh-adapter@0.1.0` | `0.2.1-rc.2`   | `86426546ac8ad8ef6146c1b6606a2c67f130cf9b8e6e4229a6133f5195327773` |
| `@teloa/node-dsh-adapter@0.1.0` | `0.2.1-rc.3`   | 同上                                                               |

1. 两次连接都通过原配对握手。组件页在连接时读到本次实际安装的版本，断开后显示上次报告已经离线。
2. 本机合成模型在第一轮收到随机设备收据号，回答保存成功。换到第二版后，本人在同一对话中请助手核对上一条收据。模型实际收到的历史包含原号码，第二轮用户输入不含该号码。Node 两次上报相同的原生会话号。
3. 同一条工作台 SSE 订阅读到两个版本的实际回复。每次断开 Node 后，平台仍能从业务库逐条返回相同的消息、编号和正文。
4. 每个版本分别验证两个合成工具请求。批准后只写入目标一次，由 Node 独立读回收据。批准后、发出许可前撤回，原执行取消，目标写入次数为零。

发行基线仍是 [DSH rc.2](../../../../config/dsh-baseline.json)。测试单独安装 rc.3，候选锁文件记录的 DSH 包均为该精确版本。此次候选锁文件 SHA-256 为 `dcd3c0517ae719a30df8e436bcdf26e10578a0b29ad2e3bcc6119732dfba871f`。候选包安装有 peer 依赖提示，上述场景在两次独立安装中均通过。是否把候选版升为发行基线，以及未覆盖的扩展组合，仍由下一次升级单独验证。

## 复验

从工作树根目录运行，需使用项目规定的 Node、pnpm、测试 PostgreSQL 容器和已构建的工作台。准备候选包时从 npm 读取公开依赖。模型请求只发往本机的测试服务。

```sh
pnpm build:community-native
candidate_adapter="$(node tests/community/engine-upgrade/prepare.mjs 0.2.1-rc.3)"
TELOA_DSH_CANDIDATE_ADAPTER="$candidate_adapter" node --test tests/community/engine-upgrade/compare.mjs
```

测试准备脚本把适配器的同一份编译产物和协议包复制到独立临时工作区，仅在该工作区安装候选依赖。[准备候选包](../../../../tests/community/engine-upgrade/prepare.mjs) · [两版对照](../../../../tests/community/engine-upgrade/compare.mjs)

## 已开始生成时停止

补齐 C02 停止入口后，固定新平台重新对照两版 DSH。这次工作台 HTML 和 JavaScript 入口的组合摘要均为 `08b836054e178f0151adea3f4298cd9e693933bfaa10cd081bf3d524fc81399b`。每版各开一段独立对话，在模型仍保持响应连接时请求停止。原生驱动退出，模型连接关闭，平台收回临时输出并记录原执行已取消。此前的握手、已批准和已撤回工具调用、原生会话接续、平台历史、SSE 测项也同时重跑通过。[对话停止验收](../../migrate-workbench-interface/evidence/conversation-stop.md)

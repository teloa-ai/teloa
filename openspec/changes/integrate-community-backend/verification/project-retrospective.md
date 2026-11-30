# 已完成项目的复盘

本人负责的项目在最终成果通过验收后，才能提交复盘。平台保存项目修订、作者及固定正文，原请求可读回原版。Firefox 从项目页提交第二版，让已提交的响应丢失，刷新后核对原请求，并从项目或「需要你」打开第二版。第一版仍按原地址可读。合成验证覆盖跨项目读权、旧版本提交校验，以及提交前后资料和员工记忆计数一致。[本人入口与提交回执](../../../../tests/community/project-retrospective.test.mjs)

固定版 DSH 的负责人在完成项目后新开项目对话，通过实际工具读到项目修订并提交复盘。两种 Node 连接方向各使用原配对通道和本次执行权限，沿用待验收成果和项目设置调整的回归。协议 14 启用复盘协商，旧版握手用例继续核对 32 项能力报文。[双向真实 Node 与旧版握手](../../../../tests/community/project-milestone-node.test.mjs) · [旧版协议用例](../../../../tests/community/node-protocol-versions.test.mjs)

macOS 和 Ubuntu 均构建了工作台、平台、Node 与固定 DSH 适配器。使用 `node --test --test-concurrency=1 --test-reporter=tap` 运行 `node-protocol-versions`、`project-adjustment`、`project-milestone-node`、`project-retrospective` 四个用例文件，两边各通过 12 项，无失败或跳过。初次联调发现旧版报文可能包含 34 项能力，已在 Node 按旧协议的 32 项上限收敛，再用相同四组用例复验。OpenSpec 严格校验 7 项通过，变更文件质量检查通过。

经验采纳到团队资料或员工记忆的接口和验收待接通。

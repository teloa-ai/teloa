# 已完成项目的复盘

本人负责的项目在最终成果通过验收后，才能提交复盘。平台保存项目修订、作者及固定正文，原请求可读回原版。Firefox 从项目页提交第二版，让已提交的响应丢失，刷新后核对原请求，并从项目或「需要你」打开第二版。第一版仍按原地址可读。合成验证覆盖跨项目读权、旧版本提交校验，以及提交前后资料和员工记忆计数一致。[本人入口与提交回执](../../../../../tests/community/project-retrospective.test.mjs)

固定版 DSH 的负责人在完成项目后新开项目对话，通过实际工具读到项目修订并提交复盘。两种 Node 连接方向各使用原配对通道和本次执行权限，沿用待验收成果和项目设置调整的回归。协议 14 启用复盘协商，旧版握手用例继续核对 32 项能力报文。[双向真实 Node 与旧版握手](../../../../../tests/community/project-milestone-node.test.mjs) · [旧版协议用例](../../../../../tests/community/node-protocol-versions.test.mjs)

macOS 和 Ubuntu 均构建了工作台、平台、Node 与固定 DSH 适配器。使用 `node --test --test-concurrency=1 --test-reporter=tap` 运行 `node-protocol-versions`、`project-adjustment`、`project-milestone-node`、`project-retrospective` 四个用例文件，两边各通过 12 项，无失败或跳过。初次联调发现旧版报文可能包含 34 项能力，已在 Node 按旧协议的 32 项上限收敛，再用相同四组用例复验。OpenSpec 严格校验 7 项通过，变更文件质量检查通过。

## 本人采纳一段经验

在窄屏 Firefox 核对第二版时，选择「下次怎么做」和在岗项目成员，保存为员工记忆。首个请求已提交并丢失响应，重载后从原复盘核对回执，员工只能读取为自己采纳的段落和依据。通过同一项目第一版保存团队资料，核对只在目标团队登记、资料指回第一版和原段落。越权请求不会占用后续合法请求的编号，重复提交原请求读回原结果，同一段落向同一目标重复采纳会被拒绝。[浏览器操作和资源计数](../../../../../tests/community/project-retrospective.test.mjs)

在 macOS 和独立 Ubuntu 上重建平台、协议与工作台，执行工作台 TypeScript 检查，并用 `node --test --test-concurrency=1 --test-reporter=tap` 运行 `project-retrospective.test.mjs`、`memory-boundaries.test.mjs` 和 `material-versions.test.mjs`。两端各通过 7 项，零失败、零跳过。

## 目标重查与采纳回执

2026-12-01，`1ee7ae1f` 的 macOS 整轮在第 322 项后停在复盘用例。对运行中的合成数据库做只读查询，查询到两份复盘和一份已有的团队采纳，员工采纳尚未写入。旧用例无限等待模拟断线的响应。约 11 分钟后仅终止该用例进程，整轮记录该文件失败并继续执行其余用例。

新用例暂停实际的采纳目标查询，确认读取期间按钮不可用。读取完成后，从已能提交的按钮使用键盘，核对浏览器实际发出的 POST 和服务端断开前的提交状态。刷新后以原请求号查回采纳结果。两处模拟断线都设定了最长等待时间。macOS 和独立 Ubuntu 各通过 1/1，用时 18.6 秒和 16.1 秒。[浏览器回归](../../../../../tests/community/project-retrospective.test.mjs)

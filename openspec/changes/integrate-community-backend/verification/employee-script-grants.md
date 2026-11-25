# 按员工与固定版脚本授权

2026-11-25，两个团队采用同一份合成程序，各有一名盘点员和一名复核员。通过登录后的团队员工页为甲组的一名员工勾选 `total`。甲组另一名员工和乙组两人都没有因此取得许可，`stock` 也未自动获准。[工作台和正式接口验收](../../../../tests/community/employee-script-grants.test.mjs)

- 程序文件已经核验，尚缺本人对该版本的许可时，平台拒绝员工授权。本人许可后，过期许可修订、未声明的脚本、跨团队员工和员工视角的管理请求均被拒绝。
- 员工授权写入后截断 HTTP 回执。刷新 Firefox，点击「核对原程序许可请求」取回原修订。浏览器只发读取请求。用同号改选另一个脚本返回 409。同时授予同一个脚本两次，分别返回 200 和 409。
- 撤销整版程序许可后，仍能在原员工页单独撤销 `total`。第一次决定保留为修订 1，当前决定是撤销后的修订 2。再次查询或提交第一次请求，所得修订没有增加。

执行 `node --test --test-concurrency=1 tests/community/employee-script-grants.test.mjs tests/community/skill-program-permissions.test.mjs`，5/5 通过。程序在 Docker 中的执行有[单独的验证](managed-tool-isolation.md#用团队固定版程序实际计算)，本页的勾选不会启动程序。[操作说明](../../../../docs/teams/extension-preparation.md#为团队准备技能程序)

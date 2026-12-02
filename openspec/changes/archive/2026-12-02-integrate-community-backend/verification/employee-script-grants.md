# 按员工与固定版脚本授权

2026-11-25，两个团队采用同一份合成程序，各有一名盘点员和一名复核员。通过登录后的团队员工页为甲组的一名员工勾选 `total`。甲组另一名员工和乙组两人都没有因此取得许可，`stock` 也未自动获准。[工作台和正式接口验收](../../../../../tests/community/employee-script-grants.test.mjs)

- 程序文件已经核验，尚缺本人对该版本的许可时，平台拒绝员工授权。本人许可后，过期许可修订、未声明的脚本、跨团队员工和员工视角的管理请求均被拒绝。
- 员工授权写入后截断 HTTP 回执。刷新 Firefox，点击「核对原程序许可请求」取回原修订。浏览器只发读取请求。用同号改选另一个脚本返回 409。同时授予同一个脚本两次，分别返回 200 和 409。
- 撤销整版程序许可后，仍能在原员工页单独撤销 `total`。第一次决定保留为修订 1，当前决定是撤销后的修订 2。再次查询或提交第一次请求，所得修订没有增加。

执行 `node --test --test-concurrency=1 tests/community/employee-script-grants.test.mjs tests/community/skill-program-permissions.test.mjs`，5/5 通过。程序在 Docker 中的执行有[单独的验证](managed-tool-isolation.md#用团队固定版程序实际计算)，本页的勾选不会启动程序。[操作说明](../../../../../docs/teams/extension-preparation.md#为团队准备技能程序)

## 2026-11-29 · 从员工深链核对授权

macOS 冻结候选 `ae5df10b` 的全量回归在员工页等待「选择技能程序」时超过 12 秒。保留原构建与原浏览器设置单独重跑该文件，两项均通过，用时 48 秒。首次超时的原因尚未确定。

当前员工授权用例从回环地址打开工作台，先核对登录响应和首次员工深链收到的会话状态。原有操作时限、丢回执后的读取、跨员工和跨团队断言均保留。与固定版程序许可联跑，macOS 6/6 通过（97 秒），Ubuntu arm64 6/6 通过（53 秒）。[员工授权](../../../../../tests/community/employee-script-grants.test.mjs) · [固定版程序许可](../../../../../tests/community/skill-program-permissions.test.mjs)

## 在员工页核对脚本请求的应用操作

在基线 `fccdc373`，团队采用的库存应用将 `read` 声明为读取、`adjust` 声明为写入，技能另请求了该版本未列出的 `archive`。员工授权页能显示账号记录，却无法从该页核对操作声明。Firefox 在已收到原账号记录后等待「应用声明为读取」超时。

在同一团队和固定版技能上复验，三个操作分别显示读取、写入和版本未列出。另一个发布来源的同名应用显示团队尚未采用。切换员工时，等待新员工的查询结束才显示其账号授权；在表单中选择应用后，工具仍待本人选择。本次查看和选择共发出零次授权写入请求。[员工页用例](../../../../../tests/community/employee-script-grants.test.mjs) · [操作说明](../../../../../docs/teams/extension-preparation.md#为团队准备技能程序)

本机重建工作台后运行 `node --test --test-concurrency=1 tests/community/employee-script-grants.test.mjs tests/community/skill-program-permissions.test.mjs`，6/6 通过，零跳过，用时 30 秒。

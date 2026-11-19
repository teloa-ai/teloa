# 员工与环境就绪（C9-D02）

[C9 总览](../c9-applications-skills-and-extensions.md) · [Node 凭据来源](../../foundation/a2-teloa-node/access-and-credentials.md)

工作空间可以共用应用定义和连接。要回答某位员工能否调用具体工具，还要看所选连接、绑定账号、该员工的工具授权，以及实际执行环境能否访问服务或运行程序。例如云端 Node 已装工单 CLI，本机仍可能缺这个程序。

页面指出具体缺项和补配位置，如“员工尚未绑定账号”“所选账号无写入权限”“员工尚未获准创建工单”“本机 Node 缺少 CLI”。节点离线或探测失败时说明当前无法确认。用户可继续使用已经就绪的能力。

凭据默认由平台保管。用户也可以为指定环境明确选择环境变量，缺少凭据时沿用所选来源提示补配。员工使用自己的绑定账号，后台同步使用其服务账号。就绪状态用于说明准备情况，执行时平台和 Node 仍核对有效授权与审批。[工具审批](../../core/b2-authorization/tool-approval.md)

同团队员工可以共用工作环境。Shell 按普通工具授权，授权后使用环境实际开放的文件、程序和登录态，平台不逐条分析 Shell 内的命令。[团队共享环境与 Shell](../../foundation/a2-teloa-node/alignment-review.md#shell-工具授权node-d12)

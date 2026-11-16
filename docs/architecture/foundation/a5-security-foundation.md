# A5 安全底座

[架构总览](../../architecture-design.md) · [产品依据](../../product-concepts-summary.md) · [决议索引](../decisions.md)

架构状态：**执行环境与扩展隔离原则已确认，其余四项待讨论**（2026-11-16）。已定 A5-D01–D05、A2-D07，本次补充扩展 A5-D06–D11 与设备参考方向 A5-D12；运行改造未实施。企业版和云工作电脑细节暂不展开，其余四项安全建议尚未成为正式决议。

前置议题：[A1](a1-execution-engine.md)、[A2](a2-deployment-topology.md)、[A3](a3-data-and-storage.md)、[A4](a4-identity-and-tenancy.md)。独立专题：[执行环境与设备接入](a5-execution-environments.md)、[远程设备调研](a5-remote-device-research.md)、[扩展隔离与热加载](a5-extension-isolation.md)、[密钥与凭据管理](a5-credentials-and-secrets.md)、[历史与现状依据](a5-security-baseline.md)。

## 沿用的边界

- 保留创造模式、自定义及带前端的兼容平台扩展，支持受控热加载；生成或安装成功不自动获得运行及员工工具授权（A1）。
- 本地与云端采用已定的 Compose 方向；跨设备 HTTP 可用、HTTPS 推荐。本地也统一登录（A2、A4）。
- 凭据与业务数据分离，业务数据保留引用，备份考虑主密钥恢复（A3）。
- 单用户、单工作空间仍有执行身份、团队及个人数据边界；服务端一致检查授权，具体审批规则由 B2 确定（A4）。
- 产品要求各用各的账号、秘密不进聊天或模型、默认能力从少开始。安全建议不能扩大既有授权。

## 已定：执行环境与设备接入

平台部署、执行目标和资源权限分别确定；终端、文件和 AI 工具绑定选定环境。默认受限执行，保留经明确授权接入真实本机与远端设备的能力；文件/命令和桌面分别授权，执行端复核，生产业务执行与平台管理边界分开。详见[执行环境专题](a5-execution-environments.md)和[确认记录](../../../openspec/changes/archive/2026-11-16-define-execution-environments/design.md#决策记录)。

该结论替代原先未确认的“社区版暂不开放全盘权限模式”建议，不等于批准全局取消隔离或审批。设备连接器和 Computer Use 仍待实现；设备接入已确认参考 OpenClaw 的服务端与设备节点思路，保留 DSH（A5-D12）；[外部方案调研](a5-remote-device-research.md)不等于选定第三方组件。

## 已定：扩展隔离与受控热加载

Teloa 管理归属、授权和状态，在对应扩展环境内复用 DSH 安装与生命周期。安装状态与可写数据独立；平台内高信任代码和用户隔离扩展分开，安装构建同样受控；第三方页面隔离，菜单由平台接入；安装、启用与使用授权分开，热更新限于对应环境。六条原则和验证边界见[扩展专题](a5-extension-isolation.md)，确认与替代关系见[决策记录](../../../openspec/changes/archive/2026-11-16-define-extension-isolation/design.md#决策记录)。

社区版只落实唯一用户和默认工作空间的路径；企业版细节和具体组件后选。兼容范围限定为符合约定的 DSH 扩展，依赖平台主进程的代码需适配或按高信任平台扩展管理。当前 HMR 仍关闭，不能把本次原则确认写成运行能力已交付。

## 仍待确认的四个方向

以下均为**待确认建议**，先定边界，具体协议、参数与组件随功能补齐。

1. **网络和外部内容都有边界。** 外部请求遵循统一策略，并在各执行环境落实；业务系统通过配置的连接访问，普通上网能力单独授权，访问内网系统需明确配置。网页、邮件、文档、工具结果和跨团队交接内容按来源处理，不能成为授予权限的指令；在工具执行端核验权限和参数，不能只依赖提示词阻止越权。
2. **凭据集中保管、按需使用。** 使用专门填写入口和独立凭据机制，默认加密保存，模型只看到引用与必要状态。优先由可信连接层代发请求；确需把凭据交给执行程序时，只提供本次所需的凭据，并把该程序视为能够接触秘密的受信任调用方。支持更换、撤销和恢复，日志与导出不带明文；建议默认无需额外部署密钥服务，外部托管保持可选。详见[凭据专题](a5-credentials-and-secrets.md)。
3. **网页登录具备基础防护。** 落实 A4 的统一登录，采用成熟的密码与会话保护、登录限速、跨站请求防护和适当的安全响应头。HTTP 继续可用，HTTPS 推荐；HTTP 不提供传输加密，提示这一差异，不能宣称登录或落盘加密弥补了传输保护。具体浏览器能力和 Cookie 策略随访问方式验证。
4. **安全事件可追溯，更新和上报可控。** 在 A4 的操作主体记录上补充登录失败、拒绝访问、授权及凭据变更、扩展启停等安全事件，内容脱敏且不记录秘密。依赖、镜像及扩展版本可追溯，安全更新按既定验证流程交付。建议产品遥测默认关闭、用户主动开启并可在应用内关闭，不采集聊天正文、业务内容和凭据；本地必要的运行日志与可选外部上报分开。

这些建议参考 [OWASP 授权检查](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)、[秘密管理](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)及[提示注入防护](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)。其中默认凭据方案与遥测默认值仍需用户确认；这四项建议未因执行环境或扩展原则确认而自动获批。具体参数、算法与协议随功能设计，当前先确认方向即可。

## 与后续议题的分工

A5 确定安全机制和不可越过的执行边界；[B2](../core/b2-authorization-and-approval.md)决定谁可授权、何时审批及撤权后的工作处理；[B7](../core/b7-observability-and-audit.md)设计完整记录体系；[C9](../modules/c9-applications-skills-and-extensions.md)细化应用、技能与扩展生命周期；[D1](../entrypoints/d1-web-workbench.md)承接界面，[D4](../entrypoints/d4-employee-environments.md)承接员工电脑。备份恢复与更新分别衔接 A3、A7。

旧稿中“社区版仅允许官方扩展”的建议与 A1 已定能力不一致，不再作为本轮方案；是否支持社区扩展和是否允许 HTTP 均不重新提请决定。容器复用方式、主密钥具体来源、密码算法、响应头参数与供应链产物清单留在相关功能设计，不先锁定实现。

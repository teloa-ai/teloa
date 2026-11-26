# A5 安全讨论的历史与现状依据

[A5 安全底座](a5-security-foundation.md) · [凭据专题](a5-credentials-and-secrets.md) · [执行环境](a5-execution-environments.md) · [按提交查看源码](a6-rewrite-package-boundaries.md#按提交查看源码)

原安全讨论整理日期：2026-11-16；当时代码基线：`11738773`。执行环境补充核对同日基于 `dd4b4931`，分别保留依据。本文件用于区分讨论线索、静态披露和已定目标，不是安全审计报告，也未执行运行测试。

## 历史盘点的适用范围

[历史快照](../baseline-snapshot.md)的基线为 `ccfdb5eb`（2026-11-13，评估于 2026-11-14）。A5 旧稿在该口径下描述会话沙箱、执行器容器、网络出口限制、令牌网页入口、凭据存储和 npm 平台扩展。实施时应分别核对实际调用路径与配置，不把旧盘点当作所有入口均已隔离或保护的证明。

旧稿中的“主密钥按钥匙串、文件、明文三档保存”不能作为当前已验证行为引用：当前凭据实现有独立的密钥来源、存储状态与历史明文处理路径，需要按具体分支判断。本次不复述为现行安全承诺，相关实现入口见提供方 `11738773:packages/harness-dsh/src/credentials/provider.ts` 和密钥来源 `11738773:packages/harness-dsh/src/credentials/key-sources.ts`。

## 本轮读取的静态证据

| 资料                                         | 能确认的文档或源码事实                                                      | 不能据此确认                                                 |
| -------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `11738773:SECURITY.md` 沙箱条目              | 披露固定的部署默认值及原生 /permission 可切换 danger-full-access 的已知边界 | 现有入口已满足新执行环境授权设计，或所有路径都无法访问宿主   |
| `11738773:SECURITY.md` 遥测条目              | 披露会话上传关闭，以及正式入口产品事件默认参与、无应用内关闭开关            | 现有代码已经默认关闭遥测；该目标已确认但属低优先级，尚未实施 |
| [A4 入口依据](a4-identity-baseline.md)       | 存在 DSH webserver 包装与运行准入接线                                       | 统一账号登录与完整网页安全防护已经通过验收                   |
| [A1 扩展兼容](a1-extension-compatibility.md) | 保留创造模式、Host/Client 和受控热加载方向；Cordis 不承担安全隔离           | 自定义扩展已完成兼容重构，或同进程插件有强制细粒度隔离       |

## 执行环境补充核对

静态核对基线：`dd4b4931`（2026-11-16）。执行器服务 `dd4b4931:packages/executor/src/service.ts` 通过 Unix socket 与安装令牌接入 Docker 执行器，并拒绝带 Origin 的连接；应用执行器契约 `dd4b4931:packages/contract/src/application-executor.ts` 只公开准备状态，不向浏览器暴露控制地址与令牌。这些是已有内部执行路径，不是已完成的个人设备连接器。

组合配置 `dd4b4931:packages/bundle/cordis.patch.yml` 仍固定沙箱默认值，并保留原生会话权限覆盖路径。本轮没有修改运行策略，不能把新设计的明确设备授权解释为现有开关已满足要求；也不能宣称统一环境选择、远程文件浏览或桌面停止功能已经验收。

A2-D07、A5-D01–D05 作为目标原则已确认，见[执行环境专题](a5-execution-environments.md)。[远程设备调研](a5-remote-device-research.md)另存官方资料、查阅日期、能力限制及适配建议，不替代 Teloa 的运行证据。

## 扩展原则补充核对

静态核对基线：`b75bff6c`（2026-11-16）。原生插件管理适配 `b75bff6c:packages/harness-dsh/src/native-plugin-manager.ts` 继承 DSH PluginManager，并按 profileDir 管理操作；组合配置 `b75bff6c:packages/bundle/cordis.patch.yml` 仍关闭 Host/Client HMR。这些事实不能证明用户扩展运行时或前端沙箱已独立隔离。

[A5-D06–D11](a5-extension-isolation.md)作为目标原则已确认，A5-D12 补记设备接入参考方向；当时运行代码未变、其余四项仍待确认；本次 D13–D17 已将原则及实施条件定稿，见下节。原执行环境基线和历史核验记录继续保留。

## A5 定稿与实施条件补充

本次文档基线为 `c034d699`（2026-11-16）。A5-D13–D16 已确认网络与外部内容、凭据、网页防护及安全记录更新上报方向；A5-D17 明确其中除凭据外的专项低优先级，只在开发者明确指示时开发。当前仅在[实施专题](a5-security-delivery-plan.md)预留职责和建议目录，未创建代码位置或修改现有运行行为。

原则已确认不代表现有网络约束、统一登录、遥测默认值或凭据恢复已符合目标；现有实现事实仍分别适用上文基线，后续功能必须重新验证。

## 公开参考与后续核验

查阅日期：2026-11-16。OWASP 的[授权](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)、[秘密管理](https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html)和[提示注入](https://cheatsheetseries.owasp.org/cheatsheets/LLM_Prompt_Injection_Prevention_Cheat_Sheet.html)资料用于核对服务端检查、最小权限、秘密生命周期及模型外的执行约束，不决定 Teloa 的产品取舍。

对应功能得到明确实施指示后，应按受影响路径验证隔离、网络范围、秘密不外泄、登录与撤销、扩展信任边界及上报开关；低优先级专项遵守 A5-D17，不自动列入普通重构。文档和 OpenSpec 检查均不代替这些测试。

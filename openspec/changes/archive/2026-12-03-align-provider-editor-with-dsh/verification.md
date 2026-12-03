# 模型提供商编辑器验收

## 界面与上游

- 在修改前的 MiniMax 卡片上，Firefox 实测悬停拖点右边缘比模型 ID 左边缘多出 9 px。修改后，在 1200、800 和 390 px 视口下，手柄与输入框均有 6 px 间隔，页面无横向溢出。样例使用本地测试平台、合成提供商以及浅色和深色主题。
- 浏览器实测第三方提供商和自定义 API 的添加页签、PackyAPI 掩码凭据、Bedrock AK/SK 和可选 Session Token。窄屏下展开行可编辑显示名称、容量和其他能力。保存和取消操作归属当前卡片。
- 上游参考为 DSH `dsh-v0.2.3-alpha.3` 的添加方式和字段校验，以及 `dsh-v0.2.3-alpha.2` 中与用户截图对应的模型目录布局。[上游代码来源](../../../../packages/teloa/workbench/src/client/models/dsh/SOURCE.md)

## 工程验证

- `pnpm build:community-native`、`pnpm --filter @teloa/workbench build`、`pnpm --filter @teloa/workbench typecheck` 通过。Vite 报告分块体积和 Zod 注释提示。
- `pnpm check:workbench-sources` 通过，53 个页面条目均有对应源码。`pnpm test:repo` 通过 25 项。
- `node --test --test-concurrency=1 tests/community/model-provider-settings.test.mjs tests/community/model-provider-runtime.test.mjs tests/community/resource-drafts-browser.test.mjs` 通过 11 项。浏览器覆盖拖动与键盘换序、保存后能力归属、窄屏展开、取消恢复默认和清除密钥、页签草稿隔离，以及延迟的模型查询回到原页签才能显示。从自定义模型配置到团队搭建的流程通过。
- 运行时用例检查 DSH 和平台发出的 Bedrock 签名请求、自定义鉴权头与凭据密文轮换。测试覆盖 API 密钥、AK/SK 和多组带前缀的 Header。
- `pnpm check:quality --base b3b73e25`、`git diff --check`、活动变更严格校验通过。归档同步了一项正式需求，`openspec validate --all --strict` 通过 13 项。
- 测试请求使用本地端点与合成凭据。外部商户账号、真实云区域、完整社区测试套件及部署不在本次验收范围内。

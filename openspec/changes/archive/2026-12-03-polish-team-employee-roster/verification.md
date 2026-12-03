# 验证记录

2026-12-03，使用本地社区版工作台、平台测试实例及内置的「安全运营团队（示例）」。正式团队使用测试数据。验收入口覆盖「团队 → 按员工列」、团队内名册、直接打开员工链接和员工档案。

## 页面与交互

- 在 Firefox 的 1480、768 和 390 CSS 像素视口查看员工列表、员工详情、档案与正式团队名册。1480 像素下，单人示例表格的外框从 162 像素收至约 127 像素，含上下边框。390 像素下按员工分组，列表与详情均可在视口内完整阅读。
- 用实际员工行进入详情，核对首屏的头像、姓名、团队、状态、职责和「打开员工档案」。示例页显示待准备事项。展开「团队名册与准备」可看到同组员工及资源。正式员工保留档案编辑、记忆、模型与工具配置、生命周期操作。
- 目录和团队详情的单选控件在桌面高 40 像素，390 像素窄屏高 44 像素。按键切换排序，打开员工档案再返回，核对团队、搜索和排序。Chrome 桌面实际展开选项、选择岗位、切换团队，并用滚轮滚动展开后的团队内容。
- 在 Chrome 强制颜色模式下，团队选择恢复系统外观。WebKit 的 390 像素触控模拟可切换排序、点员工姓名，并在档案中打开工作页签。
- 在正式员工的运行配置中选择测试模型，读取平台准备接口验证绑定已写入。刷新仍显示相同模型，改回「使用默认模型」后，平台的显式绑定已清空。从带筛选的员工深链接返回，搜索词与暂停筛选保留。

## 工程验证

- `pnpm build:community-native`、`pnpm --filter @teloa/workbench build` 与 `pnpm --filter @teloa/workbench typecheck` 通过。
- `pnpm check:workbench-sources` 通过。工作台来源清单中全部 53 项均有对应目标。
- `node --test --test-concurrency=1 tests/community/team-directory.test.mjs tests/community/team-roster.test.mjs tests/community/employee-profiles.test.mjs tests/community/memory-browser.test.mjs tests/community/team-market.test.mjs tests/community/employee-record-execution.test.mjs` 通过全部 18 项，涵盖筛选往返、分页、退役员工、档案编辑、员工记忆、团队采用和员工执行业务记录。
- `openspec validate polish-team-employee-roster --strict` 与 `pnpm check:quality --base 53cf622f` 通过。
- 归档已同步一条团队名册要求，归档后 `openspec validate --all --strict` 通过全部 13 项。

覆盖范围为本地平台测试实例与浏览器桌面、窄屏及触控模拟，未运行全仓完整测试或物理手机。

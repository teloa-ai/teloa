# 验证记录

## 回复与会话目录

在独立 PostgreSQL 测试库、回环平台和配对测试 Node 上运行 Firefox。测试模型调用通过 Node 的持久事件上报。桌面使用 1400 × 900 暗色视口，之后在独立的 390 × 844 亮色触控上下文中操作同一账号。

| 范围     | 本轮实测                                                                                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 回复用量 | 第一条回复有两次模型调用，显示 19.8K tok。点击后显示输入 19,600、输出 200、缓存读取 11,000、未缓存输入 8,600 和实际模型。第二条回复缺少一次用量回执，省略用量按钮。                              |
| 回复分支 | 从第一条回复分支，故意丢弃成功回执，重试打开原先的同一个副本。新执行收到第一轮问答，后续来源消息留在原会话。并发新建两个分支得到不同序号，错误角色、其他会话的消息、修改请求和员工视角均被拒绝。 |
| 桌面目录 | 悬停或键盘聚焦可预览目录、活动时间及状态，Escape 收起。其他会话执行期间保持预览，完成后状态变为空闲。置顶跨刷新及分页保留，行内归档后可撤销。                                                    |
| 触控目录 | 通过管理菜单点开详情、取消置顶、重新置顶、归档并撤销。预览在视口内，整页无横向溢出。归档清除原置顶状态。                                                                                         |

## 执行命令

- `pnpm build:community-native` 和 `pnpm --filter @teloa/workbench typecheck` 通过。
- `node --test --test-concurrency=2 tests/community/reply-history.test.mjs tests/community/conversation-management.test.mjs tests/community/assistant-quick-chat.test.mjs tests/community/composer-inspection.test.mjs` 通过 13 项。覆盖新交互、管理回执、整段副本附件及权限、上下文插件和输入栏统计。
- `node --test --test-concurrency=2 tests/community/conversation-directory.test.mjs tests/community/composer-triggers.test.mjs tests/community/conversation-environments.test.mjs` 通过 11 项，覆盖目录搜索、定位及切换、命令输入和跨环境历史。
- `openspec validate --all --strict` 在归档前通过 14 项，归档并同步两条主规范要求后通过 13 项。`pnpm check:quality --base 528fdc55` 通过。

本次为本机编译及回环测试。移动端采用 Firefox 触控模拟。未运行整个社区版测试集，也未进行服务部署。

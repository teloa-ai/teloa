# `9036b202` 社区回归的六项失败

| 场景                 | 原运行及复验结果                                                                                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 委托审批             | 测试退出时 PostgreSQL 容器的删除请求返回 409。单独终止仍持有监听端口的测试子进程后，继续执行其余用例。`da94db08` 修正测试容器的退出，故障注入和真实委托审批分别 1/1 通过。[退出与审批](community-suite.md#postgresql-测试容器退出)                          |
| 关键词检索的重建操作 | 测试提前拦住状态读取，请求到达时按钮还没收到鼠标按下。`da94db08` 先核对真正按下的目标，再暂缓后续的状态读取，复验本人点击重建及失去访问后清除试查结果。[检索与权限](../../2026-12-02-migrate-workbench-interface/evidence/workbench-interrupted-actions.md) |
| 员工记忆编辑         | 窗口变窄让「添加记忆」在鼠标按下与松开之间移动。`da94db08` 保留按下时的目标，主动移开仍可取消。独立 Firefox 用例从添加一直核对到撤销访问。[员工记忆入口](../../2026-12-02-migrate-workbench-interface/evidence/workbench-interrupted-actions.md)            |
| 员工任务的执行详情   | 测试直接读取了尚未展开的状态。复验先确认实际按到了原执行，再确认表单出现后它已经移动。松开后能看到这次执行的证据，拖离和键盘操作也分别核对。[执行详情](../../../../../tests/community/background/employee-follow-up.mjs)                                    |
| 持续计划分页         | 首页刷新期间禁用了已经按住的「加载更多」。复验让刷新恰好停在按下和松开之间，核对首页返回前没有发出游标请求，之后取回正确的下一页。[分页的时序](../../2026-12-02-migrate-workbench-interface/evidence/work-directory-navigation.md)                          |
| 终端更换字体后的输入 | 整串注入文本未产生预期的终端输出。复验以实际按键输入同一条合成命令，核对原 WebSocket 完整收到命令及一次回车，原终端显示预期输出。[终端输入与字体](../../../../../tests/community/workbench-display.test.mjs)                                                |

目录分页、执行详情和终端字体的复验使用同一次 `node --test --test-concurrency=1 --test-reporter=tap tests/community/{work-actions,work-directory,workbench-display}.test.mjs`。三个文件共 6/6 通过，耗时 1 分 52 秒。

相邻的团队、任务和项目目录，以及打开独立终端时六个 Firefox 标签页共用一条 SSE 的场景，共 6/6 通过。运行 `node --test --test-concurrency=1 --test-reporter=tap tests/community/{team-directory,business-task-directory,project-directory-browser,interactive-terminal-browser}.test.mjs`，耗时 1 分 53 秒。

# B01 台账的关联记录

巡检单可以选一条主设备，或逐项添加和移除相关设备。两组截图都选了「原设备名称」和「备用设备」。原图取自 `61192a3b` 的 `BusinessRecordPage` 和 `BusinessRecordReferenceField`，用原组件要求的合成列表和记录响应展示。新图是在正式工作台采用团队包后打开的录入表单。[B01 逐页要求](../../../../docs/architecture/entrypoints/workbench-migration/business.md#b01) · [团队配置说明](../../../../docs/teams/record-views-and-evidence.md#从一条记录打开关联记录)

| Firefox 视口 | 原记录表单                                                            | 独立工作台                                                           |
| ------------ | --------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1280 像素    | [原桌面表单](skeleton-screens/original-record-references-desktop.png) | [新桌面表单](skeleton-screens/current-record-references-desktop.png) |
| 390 像素     | [原窄屏表单](skeleton-screens/original-record-references-narrow.png)  | [新窄屏表单](skeleton-screens/current-record-references-narrow.png)  |

原版录入页还带有通用标题和说明字段，新表单的字段由团队包提供。页面沿用原关联下拉框、已选清单、移除、清空和刷新操作。[独立工作台的关联控件](../../../../packages/teloa/workbench/src/client/business/RecordReferenceField.tsx)

## 操作与版本

- 在 Firefox 选择主设备和两台相关设备，移除其中一条，保存巡检单。另一端把主设备改名，刷新后从巡检单进入的仍是原设备第 1 版。浏览器返回后再次编辑，主设备和备用设备均可恢复。
- 两个团队各有同名设备，向甲组巡检单传乙组事实或错误类型均被拒绝。同一多选字段包含同一设备的两个不同版本也不能保存。
- 员工获准查看巡检单后，可以看到本单。只有本人另授对应设备和来源的读取权，设备名称才出现在关联查询中。撤权后同一查询不再返回该设备。[HTTP、数据库与浏览器用例](../../../../tests/community/record-reference-fields.test.mjs)

2026-11-25，固定版本关联、手工录入和业务更正三个测试文件共 7 项通过。来源带入乙组设备时，整批被拒绝；同一批次改为甲组设备后成功保存。队列再次验证了员工经固定版 DSH 录入和撤权。同一业务视图里，浏览器先显示关联数量，展开才取获准读取的名称，点击直接进入原版。加入该列表操作后，重跑关联、业务看板和员工录入，4 项全部通过。平台、工作台类型检查及 B01 源码清册通过。

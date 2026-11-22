# C10 市场和分发

[架构总览](../../architecture-design.md) · [产品 2.18 添加、版本和状态](../../product/concepts/resources-and-versions.md#218-添加版本和状态的用词议题-4已定) · [本轮确认记录](../../../openspec/changes/archive/2026-11-19-finalize-c10-marketplace-distribution/design.md#决策记录) · [团队包准备时序图](../diagrams/team-package.md)

**首版分发范围已定（2026-11-19），具体实现与运行验证后续进行。** 社区版提供官方目录和本地文件导入。第三方目录订阅只在用户有明确需求后开发。两个入口共用准备清单，资源在部署中能否运行按 [C9](c9-applications-skills-and-extensions.md) 判断。

| 决议                                                                                    | 定稿方向                                                                                 |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [C10-D01 官方目录与校验](c10-distribution/official-catalog.md)                          | 发行附目录快照、正式安全运营包及虚构示例素材。在线索引验签，添加包时核对摘要。           |
| [C10-D02 文件导入与分享](c10-distribution/file-import-and-sharing.md)                   | 社区可用文件分享或向官方投稿。显示来源与版本，同名包分别识别，账号和业务数据留在原部署。 |
| [C10-D03 首版重复导入](c10-distribution/file-import-and-sharing.md#首版重复导入c10-d03) | 区分重试原请求与再次采用整包。                                                           |

市场默认展示业务团队、员工、应用、技能四类，其余通过筛选查找，首页先推荐安全运营。资源从官方目录“添加”，从文件“导入”，真正部署程序时才称“安装”。条目评价的上线范围见[公开评价](c10-distribution/official-catalog.md#公开评价)。[产品开箱范围](../../product-concepts-summary.md#13-开箱内容市场和要加的功能) · [B1 导入导出](../core/b1-import-and-export.md)

团队包可携带或引用的 12 类资源、每个团队独立保存的设置，见[团队包资源定义](c10-distribution/team-package-resources.md)。已有团队从其他包选取所需资源时，先查看关联依赖，再按自己的连接、来源和授权准备。[文件导入与分享](c10-distribution/file-import-and-sharing.md#整包导入与选取资源)

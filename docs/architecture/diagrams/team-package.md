# 业务团队包的准备与启用

[架构图导航](index.md) · [C10 包的 12 类资源](../modules/c10-distribution/team-package-resources.md) · [导入与分享](../modules/c10-distribution/file-import-and-sharing.md) · [团队依赖](../modules/c9-capabilities/team-dependencies.md)

官方目录和本地文件共用准备流程。包提供定义和固定版本。团队内的账号、实际授权、来源绑定及运行记录各自归属本次部署。

```mermaid
sequenceDiagram
    accTitle: 从目录或本地文件准备业务团队
    actor U as 用户
    participant P as 平台市场与团队服务
    participant C as 官方目录或本地包
    U->>P: 选择正式团队包，或导入本地文件
    P->>C: 读取指定版本的包和依赖定义
    C-->>P: 返回包内容及来源信息
    P->>P: 核对来源、版本、内容摘要及可用依赖
    P-->>U: 展示资源、依赖、冲突与所需授权
    alt 采用整包
        U->>P: 确认新建团队，重试沿用原请求
    else 给已有团队添加另一包的资源
        U->>P: 选定团队，确认要新增或复用的资源与依赖
    end
    P->>P: 准备已确认资源，记录待配置项
    P-->>U: 员工和新计划处于暂停状态
    opt 开始办理真实业务
        U->>P: 准备本团队独立环境，绑定所需来源和账号并授权
        P-->>U: 按功能显示就绪项和缺少的依赖
        U->>P: 明确启用已就绪的员工和计划
    end
```

首个安全运营团队的正式包和虚构示例素材随发行提供。干净安装且断网时，可先看示例或从同一份经核验的包另建正式团队。真实来源和账号另行绑定，示例记录留在示例团队。[离线开箱](../modules/c10-distribution/official-catalog.md#安全运营团队首次离线添加)

首版再次采用新版整包要明确另建团队。重复提交原请求仍回到原团队的准备进度。给已有团队添加另一包的部分内容时，清单先显示所选资源的连带依赖及冲突，已有版本和设置受到保护。准备失败只重试相应步骤，缺少可选依赖只影响用到它的功能。[首版重复导入](../modules/c10-distribution/file-import-and-sharing.md#首版重复导入c10-d03)

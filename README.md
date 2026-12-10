<p align="center">
  <img src="web/src-tauri/icons/icon.png" width="112" alt="无限画布 Robin Version Logo">
</p>

<h1 align="center">无限画布 Robin Version</h1>

<p align="center">基于 Infinite Canvas 的 Windows 桌面端二次开发版本</p>

> [!CAUTION]
>
> > 本项目基于 basketikun/infinite-canvas 项目二次开发，更多关于原项目的介绍和文档，请访问 [basketikun/infinite-canvas](https://github.com/basketikun/infinite-canvas)。

无限画布是一款面向图片创作的开源工作台。它把画布编排、AI 图片生成、参考图编辑、对话助手、提示词库和素材沉淀放在同一个界面里，适合用来探索视觉方案并连续迭代图片结果。

## 核心功能

- 无限画布：多画布项目、节点拖拽缩放、连线、小地图、撤销重做、导入导出。
- AI 创作：浏览器前台直连你配置的 OpenAI 兼容接口，支持文生图、图生图、参考图编辑、文本问答、音频和视频生成。
- 画布助手：围绕选中节点和上游节点对话、生图，并把结果插回画布。
- 本地 Agent：通过本机 Canvas Agent 连接 Codex / Claude Code，让 Agent 通过 MCP 操作当前画布；
- Codex App 插件：提供 Codex app 插件，安装后会自动注册 MCP 并尝试拉起本地 Agent。
- 插件系统：支持通过 URL 动态安装 / 启用 / 更新 / 卸载远程节点插件，并提供 TypeScript SDK 自行开发画布节点插件。
- 自定义接口调用：可自定义生图 / 视频接口的调用方式，灵活适配各类中转站与自建服务。
- 提示词库：浏览器前端直连多个 GitHub 开源项目，并缓存到 IndexedDB。

完整功能说明见 [功能介绍](docs/content/docs/overview/features.mdx)。

## Windows 快速开始

1. 从 [GitHub Releases](https://github.com/Robin0525/infinite-canvas-Robin-version/releases/latest) 下载 `Infinite-Canvas-Robin-Version_0.15.8_x64-setup.exe`，运行安装程序。安装器支持简体中文和英文，每次启动默认预选简体中文，也可切换为英文。升级时默认选择“Do not uninstall / 不卸载”，以保留原有画布、API 配置和本地设置。
2. 在配置中填入服务的 API 地址和密钥，选择模型后即可在画布生成内容。
3. 如需保留 Beta 中的画布，先在 Beta 导出 ZIP，再导入正式版。也可在正式版的「配置 → 本地存储」选择自动备份目录。

## 各版本新增功能

### v0.15.8

- 修复安装包内嵌版本号未同步的问题，应用显示和更新检查版本与安装包版本保持一致。
- 构建时校验版本号来源，提前发现版本清单不一致。

### v0.15.7

- Windows 安装器支持简体中文和英文，每次启动默认选择简体中文。
- 已有正式版升级时默认选择“不卸载”，保留画布、API 配置和本地设置。

### v0.15.6

- 画布生图支持阶段进度、等待计时和批量处理进度。
- 支持工作流编组、锁定和自由模式、整体拖移和缩放范围，并可复制流程组及其内部连线。
- 我的画布新增可拖宽的多级目录树，支持全部展开、全部收起及直属文件夹和画布计数。
- 桌面版支持选择本地目录，按画布库目录结构自动保存可导入的工作流 ZIP。

本版完整更新见 [CHANGELOG](CHANGELOG.md#v0156)。

### v0.15.5

- 文件夹支持递归导出全部工作流为 ZIP，压缩包按工作流标题分类保存，包含媒体及可重新导入的索引；画布库支持全部选择和取消选择。
- 增加本地回收站，删除的画布可选择路径恢复，彻底删除需要再次确认。
- 增加生成失败中文说明、日志编号、本地诊断查看和脱敏导出。
- 文件夹工作流导出采用流式打包和桌面端分块写盘，降低大文件导出时的内存峰值；进度提示展示媒体读取、ZIP 生成和文件写入阶段。

### v0.15.4

- 画布库新增嵌套文件夹，新建、重命名、复制、移动、删除及画布“移动到/复制到”均支持目标路径选择。
- 多张和批量图片生成恢复独立总览图，最多自动拼成九宫格；实际结果仍保持独立节点并可双击放大。
- Windows 安装包携带 Robin Version Codex 插件市场快照，插件和 Canvas Agent 安装入口统一指向 Robin0525 主仓库。

### v0.15.3

- 批量生成前显示循环组合、单组合生成数、总任务数和执行方式，确认后才正式提交任务。
- 左下角增加自动整理画布，可按上下游拓扑整理整个工作流，也可只整理多选节点；元素组与批量结果保持整体移动。
- 批量任务支持瞬时网关错误自动退避重试，并进一步区分固定素材与元素组的逐项组合输入。

### v0.15.2

- 迁移到上游 v0.15.1 MIT 基线，加入提示词放大编辑、本地存储统计、Agent Skill/画布资源引用和选择/移动工具。
- 加入 Windows Tauri 客户端、原生 HTTP 请求、系统另存为下载、Google Drive 团队库和 Robin Version 桌面图标。
- 元素组支持从白色悬浮工具区批量选择图片、视频、音频和文本文件，并支持把单个或多个画布元素拖入组内。
- 新建元素组自动按“元素组1、元素组2、元素组3……”编号；Ctrl + 拖动框选节点，Space + 左键拖动画布。

### v0.15.0

- 新增元素组、组内自动网格布局、成员缩略图排序和图片/视频组合提示词。
- 生成配置支持连接元素组、`@` 引用元素组、笛卡尔积批量生成，以及并发/依次两种执行方式。

### v0.14.9

- 图片大图预览支持滚轮缩放，并可使用中键或 `Space + 左键` 平移查看。
- 多选图片或视频后支持批量 ZIP 下载和按原相对位置复制。

### v0.14.8

- 新生成配置自动继承当前画布上一份配置参数。
- 支持将图片、视频、音频、文本文件或纯文字拖入画布，并支持拖到同类型节点上替换内容。
- 图片生成设置拆分为质量、1K/2K/4K 分辨率、宽高比和生成张数。

### v0.14.7

- Google Drive 团队库支持长期登录续期、共享文件夹及子文件夹浏览。
- “我的画布”卡片新增复制和重命名副本功能。

### v0.14.6

- 团队库设置支持导入 Google Cloud Desktop OAuth JSON。

### v0.14.4

- 团队库新增当前 Google 账号与登录状态、手动刷新和退出入口。

### v0.14.1

- 新增 Google Drive 只读团队库，可导入团队画布、资产和提示词。
- 新增无需 Docker 的 Windows NSIS 安装包、桌面原生 HTTP 通道和系统“另存为”下载。
- 新增面向 Robin0525 仓库的版本检查和 Codex 桌面插件工作流。

## 效果展示

<table width="100%">
  <tr>
    <td width="50%"><img src="https://i.ibb.co/TDFvGWDT/image.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/zVwJq3YS/image.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://i.ibb.co/PvY3qhhK/image.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/7D04LwN/image.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://i.ibb.co/bj30FtS5/5.png" alt="5" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/hxRvjw51/image.png" alt="image" border="0"></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://i.ibb.co/jkWsF8q1/image.png" alt="image" border="0"></td>
    <td width="50%"><img src="https://i.ibb.co/XrnfXHx7/image.png" alt="image" border="0"></td>
  </tr>
</table>

## 赞助支持

本项目长期开放广告赞助合作，欢迎品牌 / 产品投放，你的支持是持续更新的动力！

有广告赞助意向请邮箱联系：robin20529@gmail.com

## 开源协议

本项目使用 [MIT License](LICENSE)。任何人都可以免费使用、复制、修改、分发、再授权和商业使用本项目，也可以用于闭源产品。

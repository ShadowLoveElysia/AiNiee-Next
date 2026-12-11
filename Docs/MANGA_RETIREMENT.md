# 内置漫画功能退役与恢复

主仓内置 `ModuleFolders/MangaCore`、专用运行环境安装器、模型下载器及旧版漫画编辑器已经退役。独立扩展 `ainiee-manga` 尚未接入，当前版本无法运行漫画任务。此状态同样适用于 CLI、TUI、Web、MCP 和 Skills。

## 数据边界

本次移除的是随软件分发的代码和专用入口。已有 `mangaProject/` 工程、导出成品、`Resource/Models/MangaCore/` 中的用户模型、现有配置和 Profile 不迁移、不转换、不删除。

CLI 的 `manga` / `--manga` 与旧安装脚本只返回退役说明。旧 `/api/manga/*` 和 `/api/maintenance/manga/*` 返回 HTTP 410，且不再出现在 OpenAPI / MCP 工具目录中。保存的漫画任务会报错，不能作为普通文本任务执行。

实时同传继续通过 `ModuleFolders/Media/fonts.py` 发现系统字体，并读取 TTC 中的多个字体家族，不依赖漫画模块。

## 后续接入

新后端沿用独立仓库 `AiNiee-Next-Manga/work/MangaCore`。其现有资产哈希、EXIF 坐标、修订冲突、幂等回执、撤销和持久 SSE 可复用；推理、渲染、导出以及可搬迁 `.amproj` 仍待实现。主仓只通过版本化协议连接 worker，密钥由宿主管理，前端使用 Tauri 与浏览器共用的新 WebUI。

真实样页对照、图像服务调用、连续章节与 GPU 吞吐验收须按开发清单逐项完成；本次退役不表示新漫画流程已可用。
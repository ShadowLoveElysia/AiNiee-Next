# 桌面 GUI（Tauri 2）

Windows、macOS 和 Linux 桌面版复用 `Tools/WebUI` 的 React 界面和 `Tools/APIServer` 的同源 API，不另建业务后端。Tauri 2 负责自绘无边框窗口、窗口控件，以及本次后端进程的启动与退出。

> **界面迁移状态**：当前 GUI／新 WebUI 暂未提供漫画编辑器，等待后续迁移；视频翻译编辑器正在开发中。漫画编辑请使用旧版 Web 控制台。

## 下载与启动

在 GitHub Actions 的 **Windows GUI** 工作流中选择 **Run workflow**，或推送代码到 `main` / `master`。构建成功后下载 `AiNiee-Next-Windows-x64` Artifact。发布 GitHub Release 时，同一流程会自动把以下文件挂到该 Release：

| 文件 | 使用方式 |
| --- | --- |
| `AiNiee-Next-Windows-x64-portable.zip` | 完整解压，双击其中的 `AiNiee-Next.exe`；保留旁边的 `backend` 目录 |
| `AiNiee-Next-Windows-x64-setup.exe` | 运行安装向导，再通过开始菜单或安装目录的 EXE 启动 |
| `SHA256SUMS.txt` | 下载文件的 SHA-256 校验值 |
| `gui-update-manifest.json` | GUI 更新器使用的版本、commit、文件大小与 SHA-256 清单 |

**macOS GUI** 和 **Linux GUI** 分别构建和发布各自的平台包。推送到 `main` / `master`、相关拉取请求、发布 Release 或手动运行均可触发构建。拉取请求只构建，不发布。

若某个平台排队或失败，其他平台仍可更新 GitHub Release。需要补发时，在 Actions 中单独运行受影响平台的工作流。CNB 镜像会等 Windows、WebUI、macOS 和 Linux 四份清单的提交一致后再同步。

| 平台 | 系统要求 | 文件 |
| --- | --- | --- |
| macOS Apple Silicon | macOS 14+，M 系列处理器 | `AiNiee-Next-macos-arm64.dmg`、`AiNiee-Next-macos-arm64.app.tar.gz` |
| Linux x64 | Ubuntu 22.04／Debian 12 或相近运行库版本 | `AiNiee-Next-linux-x64.AppImage`、`AiNiee-Next-linux-x64.deb` |

DMG 中的应用可拖入“应用程序”；`.app.tar.gz` 保留可执行权限与内部符号链接。AppImage 首次下载后需赋予执行权限，或通过 DEB 包安装。Mac 包尚未配置开发者证书和公证。Intel Mac 的 MediaPipe／NumPy 依赖不兼容，本轮按用户选择提供 Apple Silicon 完整版。

所有平台携带独立 Python 3.12 与基础依赖。POSIX 运行时保留内部链接与执行位，构建过程会验证搬迁后的 Python、实际 About／preferences HTTP，以及 `.app`、AppImage、DEB 内的后端。原工作流不再按目录数量查找 Python，统一使用 uv 定位解释器并校验 `sys.base_prefix`，避免 minor 版本别名被当作第二套环境。

支持 Windows 10/11 x64。包内携带 Python 3.12 和基础翻译依赖，用户端不需要 Python、Node.js、Rust 或 uv。WebView2 为 Windows 必需组件；缺少时使用安装版，由安装向导下载并安装。便携版在已有 WebView2 的机器上直接启动。

漫画、语音和视频的额外推理运行时与模型仍按现有模块按需准备，不随基础 GUI 包预装。当前工作流未配置代码签名证书。也可手动运行新安装器或替换完整便携包升级。

## 关于与更新

“设置 → 关于”提供项目图标、地址、版本、更新层级下拉框、“检查更新”和“自动更新”。正式版跟随 GitHub 正式 Release，测试版使用以 `B` 结尾的版本号，开发版检查 `main` 最新 commit。自动更新只负责检查与提示，下载和更新均需用户确认；详细交互见[新 WebUI 说明](../WebUI/README.md#关于与更新)。GUI 的更新配置独立于 CLI／TUI，原有更新入口保持不变。

便携版下载并校验完整便携包，在退出当前 GUI 后只替换安装目录的 `AiNiee-Next.exe` 和 `backend`，再重新启动；用户数据仍保留在现有用户目录。原包父目录会保留 `.ainiee-previous-*` 备份，确认新版运行正常后可手动清理。安装版下载并校验 EXE 后打开安装向导；源码 WebUI 更新后需要重新启动服务。下载、校验与解压期间可取消；交接或安装器已经启动时显示完成结果，不能再取消已交接的更新。

macOS／Linux 现阶段通过“关于”按层级检查和提示，通过发布页下载对应平台的新包手动替换／安装；不会调用 Windows 更新器。它们的构建工作流与 Windows 共用串行发布任务，避免争抢同一个开发版 Release。

Windows GUI 工作流同时生成 Windows 更新包和包含已编译新 WebUI 的源码更新包，并在同一发布任务附加各自清单。正式／`B` 测试 Release 按 tag 同步版本；`main` 开发构建发布到 `web-dist-gui-dev-build` 预发布条目，发布前再次核对最新 commit。`master`、拉取请求和其他分支的手动构建仅保留 Artifact。开发产物与最新 commit 不符或尚未构建完成时，客户端会提示稍后检查。

## 窗口与运行数据

外框由透明窗口、16px 圆角容器与 CSS 阴影组成，不依赖系统圆角。32px 标题栏、最小化／最大化／还原／关闭按钮沿用 WebUI 的主题变量和 Lucide 图标；拖动标题栏移动窗口，双击切换最大化。最大化时移除外缘留白、圆角和阴影。浏览器版本不显示桌面外框。

Windows 最小化时隐藏到系统托盘，后台任务继续运行。单击或双击托盘图标、选择右键菜单的“显示主窗口”，或再次启动应用可恢复窗口；右键菜单“退出”会执行正常的后端清理。关闭按钮仍退出应用。托盘不可用时保留任务栏最小化。

后端仅监听 `127.0.0.1:18791`，端口已占用时报告启动失败，不连接到不明已有服务。Tauri 原生权限限定在该地址的主窗口，只允许窗口控件所需操作；网页仍通过原有同源 Cookie 鉴权调用业务 API。

程序把可写工作区放在 `%LOCALAPPDATA%\io.github.ainiee-next.desktop\backend`，配置、方案、记录和模型保存在其中的 `Resource`。便携版和安装版共享该用户数据，并限制为单实例。升级刷新随包代码，只向 `Resource` 补充缺少的默认文件；发行版本元数据单独更新，用户配置保留。附加插件文件保留。

关闭窗口会先请求现有 API 生命周期停止任务与辅助作业，再等待后端退出；超时只回收本次应用拥有的进程。应用异常退出时，后端通过父进程管道断开检测启动清理。

## 本地构建

需要 Windows x64、Node.js 22、Rust stable、Visual Studio C++ Build Tools、uv，以及可访问 npm / PyPI / crates.io / Python 独立运行时下载地址的网络。所有命令从项目根目录执行。

```powershell
npm ci --prefix Tools/WebUI
npm run build --prefix Tools/WebUI
npm ci --prefix Tools/TauriShell

uv python install 3.12 --install-dir tmp/windows-gui-python --no-bin --no-registry --no-config
$runtimeInfo = python Tools/TauriShell/runtime_paths.py --install-dir tmp/windows-gui-python | ConvertFrom-Json
$runtime = $runtimeInfo.runtime
$python = $runtimeInfo.python
uv pip install --python $python --system --break-system-packages --link-mode copy --no-config --no-sources --default-index https://pypi.org/simple -r pyproject.toml
& $python Tools/TauriShell/prepare_windows.py --runtime-source $runtime
$config = Join-Path (Get-Location) 'tmp/windows-gui/tauri-build.conf.json'
npm run build --prefix Tools/TauriShell -- --config $config -- --locked
```

`prepare_windows.py` 仅接受项目 `tmp` 内的空 staging 目录，按 Git 跟踪列表和资源白名单组包，排除个人配置、profiles、队列记录、媒体个人设置、锁文件和输出目录。实际依赖版本另写入随包的 `requirements-windows.txt`。重复构建需先自行移走或清理上一次 `tmp/windows-gui/backend`。

可执行文件输出到 `Tools/TauriShell/src-tauri/target/release/AiNiee-Next.exe`，NSIS 安装器位于其 `bundle/nsis` 目录。便携版需要将可执行文件和 `tmp/windows-gui/backend` 放在同一个目录后整体压缩；自动工作流已包含此步骤。版本号从 `Resource/Version/version.json` 提取。`prepare_desktop.py` 是各平台共享入口；`prepare_windows.py` 保留原命令兼容。macOS／Linux 使用对应系统的 runner，不能在 Windows 直接生成可验证的原生包。

Tauri 窗口与资源格式参考 [Tauri 2 官方文档](https://v2.tauri.app/learn/window-customization/)，安装器行为参考 [Windows Installer](https://v2.tauri.app/distribute/windows-installer/)。

## 发布版本同步

创建正式版或测试版标签前，先在项目根目录运行现有同步工具，例如：

```bash
python Tools/TauriShell/update_assets.py stamp --release-tag V3.0.1
```

该命令同步 `Resource/Version/version.json` 与桌面外壳的 npm、Tauri、Cargo 元数据。将这六个文件一并提交，再创建相同版本的标签与 Release。

Release 工作流会在构建副本中按标签写入版本，但不会回写仓库。仅依赖这一步会让标签源码 ZIP、CLI/TUI 源码更新和 Docker 继续显示旧版本。不要用远端最新版本替代实际安装版本；已经运行的服务需重启后重新读取版本文件。

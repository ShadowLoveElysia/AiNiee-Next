# Windows GUI（Tauri 2）

桌面版复用 `Tools/WebUI` 的 React 界面和 `Tools/APIServer` 的同源 API，不另建业务后端。Tauri 2 负责自绘无边框窗口、窗口控件，以及本次后端进程的启动与退出。

## 下载与启动

在 GitHub Actions 的 **Windows GUI** 工作流中选择 **Run workflow**，或推送相关代码到 `main` / `master`。构建成功后下载 `AiNiee-Next-Windows-x64` Artifact。发布 GitHub Release 时，同一流程会自动把以下文件挂到该 Release：

| 文件 | 使用方式 |
| --- | --- |
| `AiNiee-Next-Windows-x64-portable.zip` | 完整解压，双击其中的 `AiNiee-Next.exe`；保留旁边的 `backend` 目录 |
| `AiNiee-Next-Windows-x64-setup.exe` | 运行安装向导，再通过开始菜单或安装目录的 EXE 启动 |
| `SHA256SUMS.txt` | 下载文件的 SHA-256 校验值 |

支持 Windows 10/11 x64。包内携带 Python 3.12 和基础翻译依赖，用户端不需要 Python、Node.js、Rust 或 uv。WebView2 为 Windows 必需组件；缺少时使用安装版，由安装向导下载并安装。便携版在已有 WebView2 的机器上直接启动。

漫画、语音和视频的额外推理运行时与模型仍按现有模块按需准备，不随基础 GUI 包预装。当前工作流未配置代码签名证书。桌面版本通过运行新安装器或替换完整便携包升级。

## 窗口与运行数据

外框由透明窗口、16px 圆角容器与 CSS 阴影组成，不依赖系统圆角。32px 标题栏、最小化／最大化／还原／关闭按钮沿用 WebUI 的主题变量和 Lucide 图标；拖动标题栏移动窗口，双击切换最大化。最大化时移除外缘留白、圆角和阴影。浏览器版本不显示桌面外框。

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
# 将下面路径替换为上述目录内实际的 cpython-3.12.*-windows-x86_64-none。
$runtime = (Get-ChildItem tmp/windows-gui-python -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'python.exe') }).FullName
$python = Join-Path $runtime 'python.exe'
uv pip install --python $python --system --break-system-packages --link-mode copy --no-config --no-sources --default-index https://pypi.org/simple -r pyproject.toml
& $python Tools/TauriShell/prepare_windows.py --runtime-source $runtime
$config = Join-Path (Get-Location) 'tmp/windows-gui/tauri-build.conf.json'
npm run build --prefix Tools/TauriShell -- --config $config -- --locked
```

`prepare_windows.py` 仅接受项目 `tmp` 内的空 staging 目录，按 Git 跟踪列表和资源白名单组包，排除个人配置、profiles、队列记录、媒体个人设置、锁文件和输出目录。实际依赖版本另写入随包的 `requirements-windows.txt`。重复构建需先自行移走或清理上一次 `tmp/windows-gui/backend`。

可执行文件输出到 `Tools/TauriShell/src-tauri/target/release/AiNiee-Next.exe`，NSIS 安装器位于其 `bundle/nsis` 目录。便携版需要将可执行文件和 `tmp/windows-gui/backend` 放在同一个目录后整体压缩；自动工作流已包含此步骤。版本号从 `Resource/Version/version.json` 提取。

Tauri 窗口与资源格式参考 [Tauri 2 官方文档](https://v2.tauri.app/learn/window-customization/)，安装器行为参考 [Windows Installer](https://v2.tauri.app/distribute/windows-installer/)。

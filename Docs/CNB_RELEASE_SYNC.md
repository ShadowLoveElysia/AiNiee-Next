# CNB Release 镜像与更新源

镜像仓库的[发布页](https://cnb.cool/ainiee-next/ainiee-next/-/releases)提供正式版与开发版下载。

## 自动同步

`.github/workflows/cnb-sync.yml` 在桌面端、新旧 Web 和 Docker 构建成功后检查可同步版本。同步工作流或上传脚本合入 main 后也会检查一次。

- 最新 RLS 需要 Windows、macOS、Linux、新旧 Web 共 15 个附件。Docker 的 `docker-deploy.zip` 可选，晚于其他附件上传时会随下一次检查补齐。
- GUI 开发版需要 14 个桌面与 WebUI 附件，四份更新清单必须指向同一构建提交。仅修改 .github/workflows/cnb-sync.yml 或 .github/scripts/cnb_release.py 的分支推送跳过桌面和 Docker 构建。发布和同步时核对构建提交到 main 的完整差异，仅允许这两个文件发生变化，保留实际构建提交号。
- 上传前检查文件大小与更新清单 SHA-256，并再次核对 GitHub Release 快照。
- 上传时优先处理小文件，同时最多传输四个附件。日志中的读取字节数仅表示发送端进度，单个附件须等 CNB 确认后才算上传完成。
- CNB Release 已存在则更新。指纹相同且附件齐全时跳过写入。上传失败保留草稿，全部确认后公开。
- 只同步 Release 说明与构建附件，不推送源码或 Git refs。CNB 为 Release 自动建立的本地标签使用 CNB 自身分支，不表示源码与 GitHub 一致。

## 配置与补同步

在 CNB 的「个人设置 → 访问令牌」选择「指定仓库」，限定为 `ainiee-next/ainiee-next`，仅把 `repo-release` 设为读写。仓库设置里的只读部署令牌无法创建 Release。将访问令牌保存到 GitHub 仓库 `Settings → Secrets and variables → Actions` 的 `CNB_TOKEN`，不要写进 YAML、仓库或日志。

默认 CNB 目标分支为 `main`，且 CNB 仓库应已有该分支/提交。若分支名不同，配置仓库 Variable `CNB_TARGET_COMMITISH`。

在 [Sync releases to CNB](https://github.com/ShadowLoveElysia/AiNiee-Next/actions/workflows/cnb-sync.yml) 点击 `Run workflow`，选择 `all`，可补同步最新 RLS 及当前构建完整的开发版。也可以选 `stable` 或 `dev` 单独重试。

若仅有 `prepare` 成功，检查其通知中列出的缺件和版本信息。确认相应的 `Mirror` 作业成功后，再核对公开发布页的附件。网络失败可重新运行。

## 更新包下载源

在「设置 → 关于 → 更新包下载源」选择「国内镜像（CNB）」或「GitHub」。选择保存在应用的全局更新偏好中，现有安装默认使用 GitHub。

- 两种模式都从 GitHub 读取 Release、开发版 main 提交及更新清单。「查看发布页面」仍链接到 GitHub。
- 选择国内镜像时，确认更新后按 GitHub 标签和包名从 CNB 下载更新包。客户端不查询 CNB API 或解析 CNB 页面，也不需要发布令牌。选择 GitHub 时仍使用原始附件链接。
- 下载完成后按 GitHub 清单校验大小和 SHA-256。若 CNB 尚未同步或包不一致，更新停止。可稍后重试，或手动改选 GitHub 下载。
- 切换下载源后需要重新检查更新。更新进行中不能切换。

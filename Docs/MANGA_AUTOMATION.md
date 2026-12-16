# 漫画翻译与无人值守交付

主程序的 `manga` 子命令使用受管扩展 0.6.0 及以上版本。先在漫画工作台下载扩展，或执行 `uv run ainiee_cli.py manga install` 从当前通道安装。终端会自行校验安装包并加载，无需启动 Web 服务。旧版 `--manga` 参数继续拒绝旧任务，避免误读历史工程。

## 先配置一次

```powershell
uv run ainiee_cli.py manga doctor
uv run ainiee_cli.py manga models list
uv run ainiee_cli.py manga models install recommended
uv run ainiee_cli.py manga models verify recommended
```

| 组合 | 组件 | 预计新增下载 |
|---|---|---|
| `light` | 主程序已有的 RapidOCR、OpenCV 和 Pillow | 0 |
| `recommended` | 加装 CTD、气泡分割和 Hayai INT8 | 约 473 MB |
| `quality` | 另加 LaMa 修复复杂背景 | 共约 682 MB |
| `cuda` | 独立 ONNX Runtime GPU 1.21.0 | Windows 约 213 MB，Linux 约 281 MB |

也可以指定 `ctd`、`bubble-seg`、`hayai` 或 `lama`。组合会补齐缺少的文件，已安装的增强能力保持可用。工作台在传统翻译对话框中折叠显示本地模型。需要时展开，核对待下载大小后再安装。

- 默认从上游下载。命令行可加 `--source mirror` 尝试 HF Mirror 和腾讯 PyPI 镜像，失败后重试上游。国内更新源 CNB 负责主程序及扩展 Release 附件。模型下载使用独立来源。
- 离线安装可加 `--offline D:\模型包`。把发布附件 `manga-models.json` 中对应的原始文件按文件名平放。Hayai 需要同时提供权重、分词器、配置和清单指定的 wheel。客户端校验内置摘要，离线目录不能替换受信清单。
- 所有模型下载与推理都在用户设备完成。运行组件保存在用户主目录的 `.ainiee-next/manga`。旧 Hayai 目录继续生效。模型安装经校验、推理自检后按模型切换，失败保留旧版本。切换 CUDA 环境后重新启用扩展。
- CUDA 组件适用于 Python 3.12 x64 的 Windows 或 Linux，需要可用的 NVIDIA 驱动、CUDA 12 及 cuDNN 9。安装器不修改驱动。默认优先尝试已配置的 CUDA，无法运行时回退 CPU。指定 `--device cpu` 可跳过 GPU。所有设备回退均留在本地。

## 处理一卷或多卷

```powershell
uv run ainiee_cli.py manga
uv run ainiee_cli.py manga run D:\漫画\第一卷.cbz -s Japanese -t Chinese --dry-run
uv run ainiee_cli.py manga run D:\漫画\第一卷.cbz -s Japanese -t Chinese --local-model hymt-q4 -o D:\输出
uv run ainiee_cli.py manga batch D:\漫画 -s Japanese -t Chinese --allow-cloud --max-calls 500 --resume -o D:\输出
uv run ainiee_cli.py manga run D:\工程\已译.amproj --device cpu
```

第一条打开交互菜单。批量任务按自然顺序处理目录下每个子目录、ZIP 或 CBZ。建议把输出目录放在输入目录之外。传入已存在的工程时使用工程语言。新导入的工程留在受管工程目录，刷新工作台即可找到。

- 默认传统模式使用本地识别、修补和排字。已安装 Hayai 时终端优先使用它。可指定 `--ocr rapidocr`。没有翻译授权时可以直接排印已有译稿。新稿需选择本地翻译模型或明确允许发送文本。
- 本地翻译复用媒体模块的 llama.cpp 运行库和模型目录。支持 `hymt-q4`、`hymt-q6`、`index-q4`、`index-q6`，可用 `--model-root` 指定已准备的模型根目录。请先通过本地模型设置安装模型和运行库。
- `--allow-cloud` 允许把原文和上下文交给当前翻译 API。每卷的 `--max-calls` 限制提交阶段数，实际请求次数及金额可能因重试、分块而不同。
- 图片另需 `--allow-images` 和 `--vision-model`。选择 `--ocr cloud_ocr` 发送裁图，`--ocr vision` 发送整页工作图，`--engine direct` 还使用图像编辑服务。按扩展 README 配置识别和绘图环境变量。密钥不要出现在命令行或报告中。

## 交付与恢复

```powershell
uv run ainiee_cli.py manga status
uv run ainiee_cli.py manga status JOB_ID --json
uv run ainiee_cli.py manga cancel JOB_ID
uv run ainiee_cli.py manga resume JOB_ID --allow-cloud -o D:\输出
uv run ainiee_cli.py manga report JOB_ID
```

外部工程可加 `--project D:\工程\卷.amproj`。续跑须保持原有传送范围和模型。遇到未知计费结果先核对服务账单，确认可重新提交时再加 `--retry-unknown`。增加预算时给出更高的阶段上限。取消在阶段边界生效。

默认交付目录是 `.ainiee-next/manga/exports/JOB_ID`。同一任务保留完整页序，生成 `volume.cbz`、`report.json` 和 `report.html`。自动交付优先使用当前有效的人工采纳版本。存在质量疑点时保留本次任务产生的可用译图并标明原始文件号。缺少有效译图时保留原图占位。旧工程缺少原文件名时列出卷内编号。不会把旧语言、过期脚本或其他任务的未采纳版本混进成品。

终端把带问题的完整交付标为 `completed_with_issues` 并返回成功。暂停、取消或运行错误返回非零。加 `--json` 可逐卷读取结果。结束后在 GUI / WebUI 打开工程，点击待复核计数跳转。展开“独立排版区”可以单独设置字号上限、方向、间距和坐标，也可把样式应用于本页未锁定台词。保存后执行本地排字生成候选。自动导出不改变人工采纳记录。

## 维护与发版

先发布或推送经过验证的漫画扩展提交，在主仓 Actions 变量 `MANGA_REF` 中指定完整提交 SHA。正式发布缺少有效的提交 SHA 时只发布主程序，并在构建日志中给出警告。开发构建会解析一次所选分支并按具体提交检出。私有子仓沿用只读 `MANGA_REPO_TOKEN`。发布流程在临时环境安装 wheel，检查终端交付和排版建议入口，再生成 `ainiee-manga.zip`、`manga-models.json` 与 WebUI 更新清单。CNB 同步 Release 附件。扩展 ZIP 只包含代码，模型权重独立下载。

排版建议协议见扩展的 `contracts/layout-proposal.schema.json`。只返回所选条目的几何信息、样式和字符数。建议默认预览，显式应用时校验页修订、允许修改的条目、锁定和采纳状态。外部 Agent 仍需经宿主授权接入，不能直接写工程数据库。

## 模型来源

- [Comic Text Detector](https://github.com/dmMaze/comic-text-detector) 与 [CTD ONNX 权重](https://huggingface.co/mayocream/comic-text-detector-onnx) 用于补充本地文字定位和约束修补蒙版。
- [Speech Bubble YOLOv8m-seg](https://huggingface.co/kitsumed/yolov8m_seg-speech-bubble) 提供气泡轮廓。排版前会向内收缩并检查底图，防止文字贴边。
- [Hayai OCR](https://pypi.org/project/hayai-ocr/) 与 [Supernova INT8](https://huggingface.co/JustANormalTinkerer/hayai-ocr-v2.7-supernova-onnx) 用于裁图识别。
- [LaMa](https://github.com/advimman/lama) 与 [ONNX 转换版](https://huggingface.co/Carve/LaMa-ONNX) 用于难以延续的复杂背景。纯色和可连续复制的网点优先使用本地填充。
- [ONNX Runtime CUDA](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html) 是可选加速后端。

宿主只发布组件清单。权重及其上游代码各有许可，清单中的标签来自具体模型仓库。自行再分发前需核查权重、代码和运行库的许可与署名要求。

## 从终端精修局部

`manga layout PROJECT PAGE_ID --item ITEM_ID` 显示所选台词的布局数据。附加 `--proposal FILE` 预览建议，显式追加 `--apply` 才会写入。一次修改可以整体撤销。

`manga blend PROJECT PAGE_ID BASE_ID OVERLAY_ID MASK.png --revision N` 把覆盖候选的局部合入底图候选。两张候选都须匹配当前台词，蒙版使用同尺寸灰度 PNG。黑色保留底图，白色使用覆盖画面，灰色按比例混合。该操作不上传图片，也不改变已采纳版本。

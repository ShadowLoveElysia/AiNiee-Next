<h1 align="center">
  <img src="Tools/WebUI/public/logo.jpg" alt="" width="112" height="112"><br>
  AiNiee-Next
</h1>

<div align="center">

[简体中文](README.md) | [English](Docs/README_EN.md) | [繁體中文](Docs/README_zh_CNTW.md) | [日本語](Docs/README_JA.md) | [한국어](Docs/README_KO.md) | [Русский](Docs/README_RU.md) | [Español](Docs/README_ES.md)

</div>

AiNiee-Next 是一个基于大语言模型的批量翻译工具，支持小说、电子书、文档、字幕、游戏文本以及实时音视频字幕的处理。

可通过桌面 GUI、WebUI 或命令行与终端交互菜单（CLI/TUI）使用。漫画翻译工作台支持对照原图校对台词、调整嵌字并导出 CBZ。外部 AI 客户端可通过 MCP 和 Skills 接入。

[下载最新正式版（Release）](https://github.com/ShadowLoveElysia/AiNiee-Next/releases/latest) · [V3.0.1 RLS 更新日志](Docs/update_log.md)

[点击下载最新源码 ZIP](https://github.com/ShadowLoveElysia/AiNiee-Next/archive/HEAD.zip) — 下载默认分支当前最新提交的完整源码副本。下载后先解压，Windows 用户进入解压后的项目目录，依次运行 `Windows prepare.bat` 和 `Windows launch.bat`。

## 桌面版任务监控

以《[Re：ゼロから始める異世界生活 43](https://www.kadokawa.co.jp/product/322508001000/)》为例，展开任务即可查看翻译进度、吞吐量和原译对照。图中使用 DeepSeek，并发设为 80。运行数据为模拟值。

[![简体中文任务页，显示翻译进度、RPM、TPM、书名对照和并发控制](Docs/Images/tasks-gui-zh_CN.png)](Docs/Images/tasks-gui-zh_CN.png)

## 漫画翻译效果

**[查看漫画翻译的设置与操作步骤 →](#漫画翻译工作台)**

**以下对照图展示的是漫画嵌字效果。** 漫画文本的翻译质量取决于所调用的大语言模型（LLM）。

左侧是日文原稿，右侧是校对后的简体中文译图。两页均采用传统翻译流程，由 HighRes 检测气泡，漫画扩展 0.11.0 自动匹配字体并排版。点击图片可查看原尺寸。

[![跨页对白，日文原图与简体中文译图](Docs/Images/manga-before-after-695.png)](Docs/Images/manga-before-after-695.png)

[![四格漫画，日文原图与简体中文译图](Docs/Images/manga-before-after-225.png)](Docs/Images/manga-before-after-225.png)

作品版权归原作者及相关权利人所有。

**桌面 GUI 中的漫画翻译工作台，左侧导航、页面缩略图和右侧翻译设置均已展开**

[![桌面 GUI 中的漫画翻译工作台，左侧导航、页面缩略图和右侧翻译设置均已展开](Docs/Images/manga-gui-zh_CN.png)](Docs/Images/manga-gui-zh_CN.png)

[查看漫画翻译的设置与操作步骤 →](#漫画翻译工作台)

---

## 桌面 GUI

Windows 桌面版采用 Tauri 2 和新 WebUI，提供解压即用的便携 ZIP 与 NSIS 安装 EXE，均通过 `AiNiee-Next.exe` 启动。 macOS 提供 Apple Silicon（macOS 14+）的 DMG／应用包；Linux x64 提供 AppImage／DEB，基础 Python 环境随包携带。自绘圆角窗口、标题栏和窗口按钮沿用 WebUI 的浅色／深色主题。构建和下载说明见 [Windows GUI](Tools/TauriShell/README.md)。

> 新版 WebUI 的[漫画翻译工作台](#漫画翻译工作台)可连接独立扩展 `ainiee-manga`。视频翻译编辑器正在开发中。

GUI／新 WebUI 的“设置 → 关于”提供项目地址、当前版本、检查更新与自动更新开关。更新层级可选正式版、以 `B` 结尾的测试版，以及按 `main` 最新 commit 检查的开发版；发现更新后先展示更新内容，由用户确认开始。详见[关于与更新](Tools/WebUI/README.md#关于与更新)。CLI／TUI 更新入口保持原样。

## 快速开始

### 1. 安装基础环境

项目依赖 Python 3.12 和 `uv` 包管理器。仓库根目录自带了各平台的准备脚本，首次使用直接运行对应脚本即可自动配置好基础环境：

- **Windows**：双击运行 `Windows prepare.bat`
- **Linux**：在终端运行 `bash "Linux prepare.sh"`
- **macOS**：双击运行 `Mac prepare.command`

如果你只需要翻译文本、电子书、字幕或游戏脚本，完成这一步就可以直接开始使用了。实时同传和视频翻译需要额外的语音模型环境，用到时再按后面的第 5 步单独安装即可。

### 2. 启动与首次配置

基础环境就绪后，运行对应平台的启动脚本打开主程序：

- **Windows**：双击运行 `Windows launch.bat`
- **Linux**：运行 `bash "Linux launch.sh"`
- **macOS**：双击运行 `Mac launch.command`

也可以在项目根目录直接用命令行启动：`uv run ainiee_cli.py`。

第一次启动会进入引导向导，按提示完成两步设置即可：

1. 选择界面语言（支持简中、繁中、英、日、韩、俄、西 7 种语言）。
2. 选择翻译方式：

   - **API 模式（最常用）**：在接口管理里选择平台（支持 OpenAI 兼容接口、Anthropic、Google、DeepSeek 以及 Sakura / LocalLLM 等本地模型接口），填写接口地址、API Key 和模型名称，测试连通后保存。
   - **外部 Agent 模式**：如果你希望直接调用外部 AI 助手或编程客户端的额度来翻译，可按向导开启 MCP 或外部接入引导。

### 3. 开始第一个文本或电子书任务

1. 在主菜单中选择输入文件或整个文件夹，设置源语言、目标语言和输出路径。
2. 如需使用术语表、角色设定或自定义提示词，可在规则和提示词菜单中配置并启用。运行参数和作品规则是分开保存的，切换不同作品时不用重复改接口设置。
3. 确认配置后开始翻译。运行过程中随时可以暂停、调整并发或切换备用 Key。
4. 如果中途断网或手动停止，下次选择同一个项目并选择恢复缓存即可断点续传，已经翻好的部分不会重复请求。
5. 翻译完成后，可以直接导出成品，也可以先用内置的终端编辑器或校对功能检查一遍再导出。

### 4. 启动网页控制台

如果你更习惯用浏览器操作（尤其是查看统计图表或分页编辑缓存），可以在终端主菜单里启动旧版 Web 控制台。

### 5. 使用漫画、实时同传与离线视频功能

实时同传与视频模块的推理依赖和模型体积较大，首次使用前需先运行对应的扩展准备脚本：

- **漫画翻译** 独立扩展支持一键直出和传统翻译。可本地识字、校对台词、擦字排版，或单独授权云端识别。采纳译图后可导出 CBZ。见[漫画翻译工作台](#漫画翻译工作台)。

- **实时同传与离线视频**：

  - 准备环境：Windows 运行 `Windows media prepare.bat`，macOS 运行 `Mac media prepare.command`。如果是在 Linux/WSL 下使用独立的 vLLM 语音识别服务，另行运行 `Linux qwen vllm prepare.sh`。
  - 使用方式：可通过主菜单进入，或直接运行 `uv run ainiee_cli.py live`（实时字幕，macOS 也可双击 `Mac live launch.command`）与 `uv run ainiee_cli.py video`（离线视频）。

---

## 文档与 Wiki

| 主题 | 文档 |
| :--- | :--- |
| 入门 | [图文快速上手](Docs/README_QUICK_START.md) · [DeepSeek API Key 申请](Docs/DEEPSEEK_API_KEY.md) |
| 翻译设置 | [提示词、术语表、润色与软件设置](Docs/TRANSLATION_WORKFLOW_GUIDE.md) |
| 自动化 | [工作流运行参数与继承规则](Docs/WORKFLOW_RUNTIME_PARAMETERS.md) |
| 同传与视频 | [媒体功能与模型说明](ModuleFolders/Media/README.md) · [macOS 同传测试指南](Docs/MACOS_LIVE_TRANSLATION_TEST.md) |
| MCP | [服务接入](Tools/MCPServer/README.md) · [客户端使用指南](Tools/MCPServer/MCP_CLIENT_GUIDE.md) |
| Skills | [HTTP、CLI 与 Python 调用](Tools/Skills/README.md) |
| Agent | [Headless Agent 使用说明](Tools/Agent/README.md) |
| 扩展开发 | [插件编写](PluginScripts/README.md) · [Reader / Writer 编写](ModuleFolders/Domain/FileAccessor/README.md) |
| 游戏文本 | [StevExtraction 使用说明](Tools/StevExtraction/使用说明.md) |
| 更新 | [更新日志](Docs/update_log.md) |
| 其他语言 | [English](Docs/README_EN.md) · [繁體中文](Docs/README_zh_CNTW.md) · [日本語](Docs/README_JA.md) · [한국어](Docs/README_KO.md) · [Русский](Docs/README_RU.md) · [Español](Docs/README_ES.md) |

---

## 主要功能

### 文本、电子书与游戏本地化

- **按需注入设定**：发送请求时只匹配当前片段里真正用到的术语和禁翻词，支持英文词形变化和词边界判断，减少无关信息对模型的干扰。
- **角色召回与分卷时间线**：根据前后几行的名字、别名、敬称、人称和口癖自动带出当前在场角色；多卷本小说可以按卷号记录角色和设定变化，翻前几卷时不会误用后几卷才出现的新译名。
- **多种一致性参考（可选）**：支持同项目重复长句的翻译记忆参考、基于本地关键词匹配的历史译文参考，以及基于工具调用的剧情摘要与人物记忆（开启记忆模式后为了保证前后顺序，会自动切为单线程运行）。
- **容错与补译**：自动保护代码块、占位符、换行和首尾空白；收到回复后校验行数、编号和外文残留。一批里如果只漏译了少数几行，会单独补译缺失行并拼回原位，不用整批重翻。
- **润色与校对审阅**：支持独立润色流程、基于规则的符号/占位符检查，以及 AI 校对建议。校对建议记录了原文指纹，可以在终端或网页端逐条接受、拒绝或撤销，不会误覆盖你手动改过的译文。
- **电子书整理工具**：支持异常 EPUB 保守读取（含正文噪声与日文注音过滤）、嵌套文本提取与原书结构内回写、编码与声明同步、译后目录及章节标题同步、横竖排切换、解除强制字体与字号、正文段落预设、局部链接修复、图片压缩与 WebP 转换及引用同步、双语 EPUB、语言与书名元数据整理、系列卷号识别与统一命名、系列元数据写入及批量自动合订、TXT 自动分章转 EPUB，以及日译中引号规范化；支持利用翻译缓存调整导出设置后重新导出。另附有系列电子书批量整合脚本（`Tools/Ebook/批量电子书整合.py`）和游戏文本提取工具（`Tools/StevExtraction`）。

### 漫画翻译工作台

在新版 WebUI 或桌面版中打开“漫画翻译”，下载并手动启用独立扩展。下载源和版本通道跟随“设置 → 关于”。默认仅在本地审校独立的 `.amproj` 工程。云端一键直出不适合保密稿件。旧内置漫画引擎与编辑器已退役，旧工程请使用退役前版本读取。

使用 0.8.0 及以上扩展时，选择“传统翻译”即可在画布上校对。

#### 嵌字与审校

支持字体选项的扩展可在「设置 → 漫画翻译」或传统翻译侧栏选择中文对白字体与标点风格。默认隐藏换行、换列处的逗号，行内逗号照常显示。可选择保留原标点，或进一步精简句末标点。

漫画扩展 0.11.0 起，自动匹配会参考同页相近字号的对白选择字重。识别出的泡外手写批注优先选用[小赖字体 Xiaolai](https://github.com/lxgw/kose-font/releases/tag/v3.126)，遇到复杂底色时按字形周围的对比度调整描边。也可在「中文对白字体」中单独选择小赖或霞鹜文楷。使用旧版扩展时，已选的小赖暂用文楷，保留原偏好。

随附字体还包括[资源圆体](https://github.com/CyanoHao/Resource-Han-Rounded)、[思源黑体](https://github.com/adobe-fonts/source-han-sans)、[思源宋体](https://github.com/adobe-fonts/source-han-serif)和[霞鹜文楷](https://github.com/lxgw/LxgwWenKai)。字体由 Cyano Hao、Adobe、LXGW、Nozomi Seto 和 Klee 项目作者提供，采用 SIL OFL 1.1 许可。小赖字体由 LXGW 基于 Nozomi Seto 的濑户字体改造。各字体的版权声明和许可全文随扩展收录在 `ainiee_manga/fonts/`。

支持整卷自动处理的扩展会在「翻译整卷」侧栏提供三种工作流。默认「智能审校」完成后定位到问题页。「全自动」直接提供阅读稿和报告。「专业精修」停在台词稿。可以勾选同一语言方向的其他工程，按选择顺序连续处理，卷号递增，每卷分别限制调用次数。离开工作台后仍由扩展运行，请保持主程序和扩展开启。旧扩展沿用原有流程。

「设置 → 漫画翻译 → 高级选项 → 自动修复」默认开启。开关保存在本机，作用于新任务。每个文字框最多尝试两轮局部清字、重排和核字。关闭后仍保留正常处理与质检。云端精简对白和整页视觉复核默认不勾选，需要单独授权，可能产生额外费用。终端新建传统任务可指定 `--no-auto-repair`。

阅读稿按原页序生成，优先保留有效人工定稿。建议检查的页面保留译图，无法安全交付的页面会标明原图占位。打开「待复核」可对照原图、清字底图和译图，并跳到有问题的台词。自动交付不改变人工采纳记录。严格导出仍要求所有页面已采纳或已确认无字。

- **调整文字框**　点“框选文字”，在原图或译图上拖出至少 9 × 9 个原图像素的矩形。拖动框内移动，拖边或角缩放。两侧和“位置与属性”共用一组坐标。方向键微移，按住 Shift 用方向键调整右下角。
- **编辑文字**　双击原图上的框改原文，双击译图上的框改译文。Enter 结束，Shift+Enter 换行，Esc 撤销本次输入。清空译文可保留原图。编辑和预览不生成候选，点“保存并合成”后再审校、采纳。
- **补译一处**　点“框选重译”拖出范围，或选中已有框点“重译此框”。识别使用原图裁片，在本机完成。核对文字后可只回填原文，或确认费用后只提交这段文字。覆盖多个框时可选择替换或新增，请避开锁定框、水印和角标。失败或版本冲突时保留原稿。
- **暂停与终止**　暂停会等待安全检查点，保留已返回的回执。修改暂停页后先保存，恢复时使用原任务 ID 和授权范围。终止不可恢复，已发送的请求仍可能计费。结果未知时先核对账单。

运行 `uv run ainiee_cli.py manga` 进入终端菜单。也可以用 `manga status` 查看任务，用 `manga pause 任务ID`、`manga resume 任务ID`、`manga terminate 任务ID` 控制任务。恢复云端任务时需再次提供相同的授权参数。终端整卷任务会自动合成，阅读版 CBZ 保留有疑问的页面，HTML 和 JSON 报告列出原文件名。

支持精细排版的扩展可在“排版与字号”中开启“仅调排版”。拖动虚线框只改变译文位置和范围，原文字框和清字底图不变。“恢复自动排版”清除该框的手动排版设置，保留台词和人工换行。已有字号继续作为上限。固定字号放不下时，调整排字区、方向或换行后再保存。旧扩展不显示这些选项，含固定字号的新稿请使用兼容的扩展打开。

传统排版参考 [Koharu](https://github.com/koharu-rs/koharu) 的整段断行、竖排混排和气泡分行思路，使用本地字体测量和现有分割蒙版独立实现。竖排从右向左齐头，短数字和连续问叹号可合占一格。中文断句确定后，整组竖排对白会在气泡安全区内移动，兼顾居中和边缘留白，不改变分列和标点。缺少可靠气泡轮廓时退回矩形，保留人工检查和调整入口。

**HighRes** 是来自 [Koharu](https://github.com/koharu-rs/koharu) 的高分辨率漫画版面检测模型。[ONNX 权重](https://huggingface.co/erdeneetemp/koharu-layout-highres-onnx) 约 175 MB，采用 Apache-2.0。单模型标识仍为 `koharu_layout_highres`。

#### 漫画语言工作台

配套扩展 0.10.0 起，打开工程后点击“语言工作台”展开右侧栏。初次使用默认本地识别，优先 Hayai，未安装时使用 RapidOCR。本地可执行识别、术语检查和排版。需要翻译 API、视觉识别或模型审校时再选“云端进阶”。翻译与审校可分别跟随主程序的翻译和润色预设，也能单独选择其他已配置接口。常用选择自动保存在用户目录 `.ainiee-next/manga/language-preferences.json`，卷号和系列随工程。密钥由主程序管理，图片授权和付费确认仅当次有效。

选择当前页、指定文字框或整卷。OCR、文本翻译、文本审校和异常译图视觉复核分别使用 API 预设。更换预设不会写回全局 Profile。图像服务要求兼容 Chat Completions 图片输入。视觉双语还要求 JSON 输出。图像编辑沿用原先配置的一键直出接口。

- 先执行“仅识别原文”，在“原稿与结果”中检查。已有人工稿优先于识别记录。选择“复用原稿翻译”时，只提交已保存原文、相关上下文和规则，不会重跑识别或上传图片。没有原文的页会标出。要重新看图时，明确选择重新识别或视觉双语。
- “视觉识别并翻译”对每页发起双语请求，校验阅读顺序、原文、译文和坐标，保存原文后按规则检查译文并本地排版。重试、独立审校和视觉复核可能增加调用。结果存疑时请检查原文和定位。与云端图像编辑分开授权。
- “生成对比译稿”和“生成审校候选”保留现稿，按框选中后才采纳。直接重译、术语修复和自动审校会更新未锁定的稿件。采用新稿后请重新合成。已有锁定项保留原译文和排版。术语检查不会自动采取模型建议。
- 选择规则档案和卷号后，主程序按卷解析术语和人物设置。RAG 可选用主程序的关键词检索。开启一致性增强前请确认 API 支持 OpenAI 工具调用。系列名称留空时仅使用本工程。填写后可引用同目录、同系列、相同规则档案及语言对、较早卷的已采纳台词，所选翻译或审校服务可能收到这些参考。提取候选按页处理，按卷汇总，预览并确认后才合并入规则档案。
- 费用按手动填写的单次阶段参考价估算，不是供应商账单。一次文本阶段可能由多次分块请求组成。未填单价的阶段不估算。纯本地识别和命中缓存不消耗新的模型预算。

TUI 选择“漫画语言工作台”。主程序 CLI 可用下列命令。命令中的预设 ID、工程路径、卷号和调用上限请按实际情况替换。带 `--allow-cloud` 或 `--allow-images` 的命令会授权相应任务产生外部调用及费用，示例不会自动运行。

```bash
uv run ainiee_cli.py manga presets
uv run ainiee_cli.py manga run INPUT --stage ocr --ocr vision --ocr-api OCR_ID --allow-cloud --allow-images --max-calls 100
uv run ainiee_cli.py manga run BOOK.amproj --stage translate --text-api TRANSLATE_ID --volume-index 14 --rules-profile RULES --glossary --series SERIES --rag --allow-cloud --max-calls 150
uv run ainiee_cli.py manga run BOOK.amproj --stage review --review-api REVIEW_ID --allow-cloud --max-calls 150
uv run ainiee_cli.py manga run BOOK.amproj --stage compare --text-api OTHER_ID --allow-cloud --max-calls 150
uv run ainiee_cli.py manga run BOOK.amproj --stage bilingual --ocr-api VISION_ID --allow-cloud --allow-images --max-calls 150
uv run ainiee_cli.py manga run BOOK.amproj --stage audit --rules-profile RULES --volume-index 14 --glossary
uv run ainiee_cli.py manga run BOOK.amproj --stage fix --text-api TRANSLATE_ID --allow-cloud --max-calls 100
uv run ainiee_cli.py manga run BOOK.amproj --stage render
uv run ainiee_cli.py manga run BOOK.amproj --stage extract --text-api TRANSLATE_ID --allow-cloud --max-calls 100
uv run ainiee_cli.py manga results BOOK.amproj JOB_ID -o report.json
uv run ainiee_cli.py manga merge BOOK.amproj JOB_ID --rules-profile RULES
```

`--stage run` 保持原有整卷交付流程。可用 `--auto-review --review-api ID` 追加文本审校，用 `--visual-api ID --allow-images` 选择视觉复核，用 `--tools` 选择工具调用记忆。批量任务用 `batch` 配合 `--volume-index` 指定起始卷。文字阶段可用 `--page-id ID` 和重复的 `--item ID` 限定范围。按需使用 `--estimate text=0.02` 等设置阶段单价。续跑沿用原预设，切换模型应对既有工程创建新任务。

`original BOOK.amproj PAGE_ID -o original.json` 导出原稿。`apply BOOK.amproj JOB_ID PAGE_ID --item ID --yes` 采纳对比或审校候选，省略文字框 ID 即采纳该页全部可变更项。`results` 加 `--rules` 可导出规则候选。检查候选后，给 `merge` 追加 `--confirm 预览签名` 才会写入指定规则档案。输出文件含工程内容，请保存在私密目录。

#### 分层导出与 Photoshop

漫画扩展 0.9.0 起，传统任务会保存每框透明文字图层。在工作台选择“分层导出”，可选当前页、指定页码或整卷。当前页使用选中的已保存候选，批量优先采用定稿，其余页用最近的有效候选。操作不会替你采纳译图。旧候选需要在传统模式重新保存并合成。云端一键直出的图片没有独立的清字底图，需先在传统模式重新合成。请使用 0.9.0 及以上扩展编辑带文字图层的工程。

- `Layers.psd` 包含隐藏的原图 Original、清字底图 Clean、默认可见的逐框栅格组 Ink 和默认隐藏的 Editable text 文字组。修改文字时请隐藏 Ink，显示 Editable text。PS 提示更新文字图层时可更新。PSD 竖排按列分为可编辑文字层。
- 解压完整文件夹，在 Photoshop 里通过“文件 → 脚本 → 浏览”运行对应页的 `Edit.jsx`。脚本从同目录的 `clean.png` 建立新文档，每框创建一个原生横排或竖排文字层，不会自动保存。字体缺失时可能替换字体，字距、描边和断行可能与 Ink 不同。仅运行可信来源的脚本。
- PNG 包含原图、清字底图、合成图、每框透明图块和 `layout.json` 坐标。PSD 单边最多 30000 像素、单页最多 3200 万像素。大卷可按页段分批下载。导出包可能含原稿及译文，请妥善保存。

#### 命令行与工作台互通

运行 `uv run ainiee_cli.py manga`，整卷和批量都可以选择一键直出或传统翻译。命令行可用 `--engine direct` 或 `--engine traditional`，未指定时保留传统模式。云端图像处理需同时明确授权图像、云端和每卷预算。下列示例仅做本地预演。

```bash
uv run ainiee_cli.py manga run INPUT --engine direct --dry-run
uv run ainiee_cli.py manga batch INPUT --engine traditional --dry-run
```

正式云端直出使用 `--allow-cloud --allow-images --max-calls N --use-profile-images`，沿用工作台保存的漫画视觉与编辑接口。也可使用环境变量和 `--vision-model`。传统翻译用本地 OCR 时只需文本授权和预算，也支持 `--local-model`。终端完成后交付阅读版 CBZ 和报告，保留可继续编辑的工程。新建工程在工作台工程目录，刷新即可打开。外部工程可执行 `uv run ainiee_cli.py manga import-project PATH.amproj` 导入快照，遇到相同工程 ID 时不会覆盖。只导入可信工程。

#### 选择运行预设与下载模型

在「设置 → 漫画翻译 → 本地模型」选择预设、单个模型、基础依赖或 GPU 环境，可下载安装、校验、修复，或移除单个托管组件。基础依赖会先检查主程序环境，缺失时整套预设安装可自动补齐。单独修复基础依赖会创建隔离的 OCR 环境。GPU 环境另装 NVIDIA 用户态运行库和 ONNX Runtime GPU，需要已有兼容驱动。修复和移除前请停用漫画扩展。请在扩展安装页校验包，或使用“更新或修复扩展”。版本号旁显示归档校验值前 12 位。

Windows 运行 `Windows comic prepare.bat`，Linux 和 macOS 运行 `bash "Unix comic prepare.sh"`。两个脚本均复用 `manga prepare [light|recommended|quality|highres] [--gpu] [--repair]`。默认准备均衡预设，已有兼容扩展通过校验后可复用。首次安装需要所选发布通道包含对应版本的扩展。已有可信本地构建时，使用 `uv run ainiee_cli.py manga install --wheel 扩展包路径 --sha256 校验值`，校验值应来自可信构建方。安装成功后原归档会保留，扩展目录的 `previous.json` 记录上一版。使用旧版程序回退前请先备份工程，旧版不能读取写有新图层的工程。

打开「设置 → 漫画翻译 → 本地模型」，选择预设和推理设备，下载缺少的组件，再启用漫画扩展。已在运行时，等任务结束后停用并重新启用。识别方式选自动，优先使用可用的 Hayai，缺少时用 RapidOCR。未下载的组件不会自动安装。侧栏和总设置共用本机偏好。勾选「固定启动表单」并首次确认后，本次工程会话中再次点击同一翻译操作可直接提交并产生费用。单页、整卷和重译分别固定，可随时取消固定。

| 预设 | 主要组件 | 建议整机内存 | 使用 CUDA 时建议显存 |
| --- | --- | ---: | ---: |
| 轻量 light | RapidOCR、OpenCV、PP-OCRv6 Medium | 4 GiB | 无需独显 |
| 均衡 recommended（默认） | CTD、气泡分割、Hayai、PP-OCRv6 Medium | 8 GiB | 4 GiB |
| 高质量 quality | 均衡加 LaMa 修复 | 12 GiB | 6 GiB |
| HighRes highres | HighRes、Hayai、LaMa、PP-OCRv6 Medium | 24 GiB | 16 GiB |

以上是单页依次处理的建议值，不含本地翻译大模型，长图和并行任务请多留余量。两张 1260 × 1834 样页在 RTX 2080 Ti 上的均衡、高质量、HighRes 峰值显存增量约为 1.7、2.3、11 GiB，包含识别和可选修复探针。其他设备未实测。

- **GTX 10 系**　先用 CPU 和均衡。尝试 CUDA 前核对具体驱动和 cuDNN 版本是否支持 Pascal，[NVIDIA 兼容表](https://docs.nvidia.com/deeplearning/cudnn/backend/v9.10.2/reference/support-matrix.html) 可供参考。自检失败选 CPU。
- **RTX 20、30、40、50 系**　Windows 或 Linux x64、Python 3.12 环境可选装 cuda。更新驱动，准备 [CUDA 12 和 cuDNN 9](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html)。Windows 可运行 `Windows media prepare.bat cuda:0` 准备复用的媒体运行库。再从组件列表安装 cuda，通过自检后选自动并重新启用。50 系需核对运行库对 Blackwell 的支持。
- **AMD、Intel 核显、Apple 和纯 CPU**　选 CPU，日文竖排推荐均衡，内存紧张选轻量。漫画 ONNX 识别和修复没有接入实时同传的 Vulkan、DirectML 或 Metal 加速。点工作台进度并展开任务详情，逐项查看实际设备。RapidOCR 显示 CPU 属于正常现象。
- **手动安装**　选择组合或单个组件，展开「手动下载与离线安装」，按原文件名放入界面所示的 offline 目录，再点「校验并离线安装」。Hugging Face 权重从 HF Mirror 发起请求，镜像可能重定向至上游。也可运行 `uv run ainiee_cli.py manga models install recommended --offline 目录`。使用 `uv run ainiee_cli.py manga doctor` 查看依赖，终端任务可指定 `--preset recommended --device cpu`。

本地 Hayai 按块识别普通对白。工程首尾页与有密集资料的页面会额外检查横向行框，属性表和技能列表可与竖排对白共存。识别后的换行和数值请在台词编辑器核对。该流程不会自动启用云端识图。复杂背景按遮罩连通块局部修补，纯色和网点优先用本地填充。

安装 PP-OCRv6 Medium 后，每张进入本地识别的漫画页都会做 2 倍分片补检。检测坐标换算回原图。新增框经本地识字后标记「补检待复核」，原画保留，确认后可单独翻译该框。已有译稿可在工作台重新识别。旧环境缺少 v6 权重时继续使用原有识别流程。长页会增加分片数和处理时间。

均衡、画质及 HighRes 预设可在传统翻译或语言工作台启用视觉 OCR 复检，使用已配置的视觉 OCR 预设。每次启动仍需确认发送裁片和调用预算。已定位且本地没读出的字才会请求复检。复检原文进入现有翻译流程，清字由本地检查决定，无法安全擦除时保留原画供复核。终端使用 `--ocr-fallback --ocr-api ID`，并提供 `--allow-cloud --allow-images --max-calls N`。

排版设计调研参考了 [Koharu](https://github.com/koharu-rs/koharu) 的文字、气泡与修补分层，[Manga Translator UI](https://github.com/hgmzhn/manga-translator-ui/blob/main/doc/SETTINGS.md) 的排版参数分组，[BallonsTranslator](https://github.com/dmMaze/BallonsTranslator/blob/dev/README_EN.md) 的气泡区域排版与样式编辑，以及 [Saber Translator](https://github.com/MashiroSaber03/Saber-Translator) 的单气泡调整与批量样式应用。以上为交互和流程参考。可用 `uv run ainiee_cli.py manga models list` 查看模型清单。

### 实时同传与离线视频

- **实时同传**：采集系统声音或指定应用进程树音频（Windows 支持只抓指定软件或游戏进程，不混入其他软件声音；macOS 通过原生 Helper 采集），经过语音分段和本地模型识别翻译后，以悬浮字幕窗展示。附带主播术语表和独立的私密双向文字互译窗口。
- **离线视频**：自动抽音降噪、语音识别并整理字幕时间轴，支持本地模型与云端 API 组合使用，最终通过 FFmpeg 封装 MKV 软字幕或压制 MP4 硬字幕。

### 自动化与外部接入

- **队列、定时与目录监听**：支持任务队列（执行中仍可修改未开始的排队项）、Cron 定时任务，以及文件夹自动监听（检测到新文件写入稳定后自动入队，支持识别系列卷号顺序）。
- **MCP / Skills / Docker**：支持启动 MCP Server（stdio / streamable-http / SSE）与 Skills HTTP/CLI 服务，可将翻译推理交给外部 AI 客户端，由 AiNiee 统一处理文件读取、校验和原子写回。容器部署可参考 `Tools/Docker/Dockerfile`。

---

## 命令行常用操作

除了交互式菜单，所有核心任务也可以直接通过命令行运行，方便写进脚本或配合自动化使用：

```bash
# 翻译文件或目录，指定输出目录、语言并自动恢复断点
uv run ainiee_cli.py translate INPUT_PATH -o OUTPUT_PATH -s Japanese -t Chinese --resume --yes

# 仅润色 / 翻译+润色一体 / 仅从缓存导出成品（不调用模型）
uv run ainiee_cli.py polish INPUT_PATH --yes
uv run ainiee_cli.py all_in_one INPUT_PATH --yes
uv run ainiee_cli.py export INPUT_PATH --yes

# 直接进入实时同传或离线视频翻译
uv run ainiee_cli.py live
uv run ainiee_cli.py video

# 启动 MCP Server 或 Skills 服务
uv run ainiee_cli.py mcp --mcp-transport stdio
uv run ainiee_cli.py --skills
python Tools/Skills/cli.py list
```

查看全部命令行参数可执行 `uv run ainiee_cli.py --help`。

---

## 支持的文件格式

| 类别 | 格式 | 说明 |
| :--- | :--- | :--- |
| 纯文本 | `.txt`, `.md` | 逐行提取与回写，Markdown 会自动跳过纯图片行和引用定义 |
| 电子书 | `.epub` | 解析内部结构与目录并回写 |
| 办公文档 | `.docx`, `.pptx` | 提取文本节点或文本框段落回写；PPTX 不识别图片内文字，部分段内混合样式会被简化 |
| 表格 | `.csv`, `.xlsx` | CSV 直接读写；XLSX 是拆成 CSV 翻完再拼回去的，复杂公式和样式保不住，纯文字表够用就行 |
| 字幕与歌词 | `.srt`, `.vtt`, `.ass`, `.lrc` | 保留时间轴和样式标记，只替换正文内容 |
| 本地化工程 | `.po`, `.json` | PO 目前处理单数条目；JSON 自动识别 i18next、Paratranz、MTool 等结构 |
| 游戏工程 | Ren'Py, Translator++, VNText | 专用格式提取与回写 |
| PDF | `.pdf` | 依赖 BabelDOC 提取段落与回填排版，扫描件效果取决于 OCR 条件 |
| 旧版 Office | `.doc`, `.ppt` 等 | 仅支持 Windows，需要本机装有 Microsoft Word |
| 其他电子书 | `.mobi`, `.azw3`, `.fb2` 等 | 需开启并安装 Calibre，转换后再处理和回转 |

---

## 注意事项

1. **视频翻译范围**：离线视频流程目前只处理音轨语音，不识别视频画面里的内嵌文字；另外长视频的自动提词目前会把整段转录一次发给模型（还没来得及做分段预算切分），片子很长时建议手动填词表或使用长上下文模型。
2. **漫画数据隐私**　本地识字、清字和嵌字在设备上完成。使用远程翻译时会发送获授权的台词及上下文，云端图像处理还可能发送整页图片。
3. **远程访问安全**：Web 控制台默认只监听本机回环地址，内置的会话校验主要用于防止本地接口被跨站乱调，不是多用户账号权限系统。如需在远程访问，请务必在受信任内网使用，或前置反向代理和访问认证。

---

## 项目参考与鸣谢

- [AiNiee](https://github.com/NEKOparapa/AiNiee)：本项目基于其核心翻译逻辑开发，感谢原作者 NEKOparapa 及贡献者。
- [manga-translator-ui](https://github.com/hgmzhn/manga-translator-ui)（[Gitee 备份](https://gitee.com/hgmzhn/manga-translator-ui)）：漫画自动处理流程、阶段拆分与运行时资产组织参考。
- [Koharu](https://github.com/koharu-rs/koharu) 提供了 HighRes 版面检测模型，其漫画工程、图层、文本块编辑和人工精修流程也为本项目提供了参考。

相关来源说明与鸣谢会持续保留，引用与复用遵循各项目的开源协议。

---

## 开源协议

本项目基于 GNU Affero General Public License v3.0 (AGPL-3.0) 开源，详情请参阅根目录下的 `LICENSE` 文件。

---

## 支持 AiNiee-Next

如果 AiNiee-Next 对你有帮助，欢迎通过[爱发电](https://ifdian.net/a/Next_ZhiXie)或下方赞赏码支持持续开发与维护。支持者会加入项目鸣谢列表，感谢每一份支持。

<div align="center">
  <img src="Docs/Images/赞赏码.png" alt="赞赏码" width="320">
</div>

---

<div align="center">
  Made by ShadowLoveElysia
  <br>
  Based on the original work by NEKOparapa
</div>

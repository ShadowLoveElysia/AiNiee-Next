<h1 align="center">
  <img src="../Tools/WebUI/public/logo.jpg" alt="" width="112" height="112"><br>
  AiNiee-Next
</h1>

<div align="center">

[简体中文](../README.md) | [English](README_EN.md) | [繁體中文](README_zh_CNTW.md) | [日本語](README_JA.md) | [한국어](README_KO.md) | [Русский](README_RU.md) | [Español](README_ES.md)

</div>

AiNiee-Next is a large language model–based batch translation tool for novels, ebooks, documents, subtitles, game text, and real-time audio and video subtitles.

Its core runs through the command line and interactive terminal menus (CLI/TUI). It also provides a web dashboard and MCP and Skills interfaces for external AI clients. It works for quickly translating a single file as well as ongoing work on long series and batch tasks.

[Download the latest source ZIP](https://github.com/ShadowLoveElysia/AiNiee-Next/archive/HEAD.zip) — Download a complete source snapshot of the default branch's latest commit. Extract it first; Windows users should open the extracted project folder and run `Windows prepare.bat`, followed by `Windows launch.bat`.

## Monitor a translation on desktop

Expand a task to see progress, throughput and the latest source and translation side by side. This demo uses [Re：ゼロから始める異世界生活 43](https://www.kadokawa.co.jp/product/322508001000/) with DeepSeek and a concurrency limit of 80. All run data is simulated.

[![English task view showing translation progress, RPM, TPM, the translated title and concurrency controls](Images/tasks-gui-en.png)](Images/tasks-gui-en.png)

## Manga translation examples

**[Set up and use manga translation →](#manga-translation-workspace)**

**The comparisons below show how the translated text is lettered on the page.** Translation quality depends on the large language model (LLM) you use.

The Japanese originals are on the left and the proofread Simplified Chinese translations on the right. Both examples use the traditional workflow. HighRes detected the speech balloons, and version 0.11.0 of the manga extension automatically selected the fonts and laid out the text. Click an image to view it at full size.

[![Double-page spread in Japanese and Simplified Chinese](Images/manga-before-after-695.png)](Images/manga-before-after-695.png)

[![Four-panel comic in Japanese and Simplified Chinese](Images/manga-before-after-225.png)](Images/manga-before-after-225.png)

All rights to the manga belong to the respective creators and rights holders.

**Desktop manga workspace with navigation, page thumbnails and translation settings expanded**

[![Desktop manga workspace with navigation, page thumbnails and translation settings expanded](Images/manga-gui-en.png)](Images/manga-gui-en.png)

[Set up and use manga translation →](#manga-translation-workspace)

---

## Quick Start

### 1. Set Up the Base Environment

The project requires Python 3.12 and the `uv` package manager. The repository root includes setup scripts for each platform. On first use, run the appropriate script to configure the base environment automatically:

- **Windows**: Double-click `Windows prepare.bat`.
- **Linux**: Run `bash "Linux prepare.sh"` in a terminal.
- **macOS**: Double-click `Mac prepare.command`.

If you only need to translate text, ebooks, subtitles, or game scripts, you can start using the program after this step. Live translation and video translation require additional speech model environments; install those separately using step 5 when needed.

### 2. Launch and Initial Configuration

Once the base environment is ready, open the program using the launch script for your platform:

- **Windows**: Double-click `Windows launch.bat`.
- **Linux**: Run `bash "Linux launch.sh"`.
- **macOS**: Double-click `Mac launch.command`.

You can also launch it from the command line in the project root: `uv run ainiee_cli.py`.

On the first launch, the setup wizard guides you through two steps:

1. Select the interface language (seven languages are supported: Simplified Chinese, Traditional Chinese, English, Japanese, Korean, Russian, and Spanish).
2. Select a translation method:

   - **API Mode (most common)**: Select a provider in API management (OpenAI-compatible APIs, Anthropic, Google, DeepSeek, and local model interfaces such as Sakura / LocalLLM are supported). Enter the API URL, API key, and model name, test the connection, and save.
   - **External Agent Mode**: To translate using the quota of an external AI assistant or coding client, follow the wizard to enable MCP or the external integration guide.

### 3. Start Your First Text or Ebook Task

1. Select an input file or an entire folder in the main menu, then set the source language, target language, and output path.
2. If you need a glossary, character settings, or custom prompts, configure and enable them in the rules and prompts menus. Runtime parameters and work-specific rules are saved separately, so switching works does not require reconfiguring your API settings.
3. Confirm the configuration and start translating. You can pause, adjust concurrency, or switch to a backup key at any time during the task.
4. If the connection drops or you stop the task manually, select the same project next time and restore its cache to resume. Already translated content will not be requested again.
5. When translation finishes, export the result directly or review it first using the built-in terminal editor or proofreading tools.

### 4. Open the Web Dashboard

If you prefer working in a browser—especially for viewing statistics, editing paginated cache entries—you can start the web dashboard from the terminal main menu.

### 5. Use Manga, Live Translation, and Offline Video Features

- Open **Manga** in the desktop app or the new WebUI to download and enable the extension. [Set up and use manga translation](#manga-translation-workspace)

- **Live Translation and Offline Video**:

  - Environment setup: On Windows, run `Windows media prepare.bat`; on macOS, run `Mac media prepare.command`. For a standalone vLLM speech recognition service on Linux/WSL, also run `Linux qwen vllm prepare.sh`.
  - Usage: Enter through the main menu, or run `uv run ainiee_cli.py live` (live subtitles; on macOS, you can also double-click `Mac live launch.command`) and `uv run ainiee_cli.py video` (offline video).

---

## Documentation and Wiki

| Topic | Documentation |
| :--- | :--- |
| Getting started | [Illustrated Quick Start](README_QUICK_START_EN.md) · [Getting a DeepSeek API Key](DEEPSEEK_API_KEY_EN.md) |
| Translation settings | [Prompts, Glossaries, Polishing, and Application Settings](TRANSLATION_WORKFLOW_GUIDE_EN.md) |
| Automation | [Workflow Runtime Parameters and Inheritance Rules](WORKFLOW_RUNTIME_PARAMETERS.md) |
| Live translation and video | [Media Features and Models](../ModuleFolders/Media/README.md) · [macOS Live Translation Testing Guide](MACOS_LIVE_TRANSLATION_TEST.md) |
| MCP | [Service Integration](../Tools/MCPServer/README.md) · [Client Guide](../Tools/MCPServer/MCP_CLIENT_GUIDE.md) |
| Skills | [HTTP, CLI, and Python Calls](../Tools/Skills/README.md) |
| Agent | [Headless Agent Guide](../Tools/Agent/README.md) |
| Extension development | [Writing Plugins](../PluginScripts/README.md) · [Writing Readers / Writers](../ModuleFolders/Domain/FileAccessor/README.md) |
| Game text | [StevExtraction Guide](../Tools/StevExtraction/使用说明.md) |
| Updates | [Changelog](update_log.md) |
| Other languages | [简体中文](../README.md) · [繁體中文](README_zh_CNTW.md) · [日本語](README_JA.md) · [한국어](README_KO.md) · [Русский](README_RU.md) · [Español](README_ES.md) |

---

## Main Features

### Text, Ebooks, and Game Localization

- **On-demand context injection**: Only glossary entries and do-not-translate terms that match the current passage are included in requests. English inflections and word boundaries are supported, reducing interference from irrelevant information.
- **Character recall and volume timelines**: Names, aliases, honorifics, personal pronouns, and speech habits in nearby lines are used to recall the characters currently present. For multi-volume novels, character and setting changes can be recorded by volume, preventing later names or translations from being applied to earlier volumes.
- **Multiple consistency references (optional)**: Supports translation memory for repeated long sentences within a project, historical translations retrieved through local keyword matching, and plot summaries and character memories accessed through tool calls. Enabling memory mode automatically switches processing to a single thread to preserve order.
- **Error recovery and missing-line translation**: Automatically protects code blocks, placeholders, line breaks, and leading/trailing whitespace, then checks response line counts, IDs, and remaining foreign-language text. If only a few lines are missing from a batch, those lines are translated separately and put back in place without retranslating the whole batch.
- **Polishing and proofreading review**: Supports a standalone polishing workflow, rule-based punctuation/placeholder checks, and AI proofreading suggestions. Suggestions record fingerprints of the original text and can be accepted, rejected, or undone individually in the terminal or web dashboard, protecting translations you have edited manually from being overwritten.
- **Ebook utilities**: Supports conservative reading of irregular EPUBs (including filtering text noise and Japanese ruby annotations), nested text extraction and writing translations back into the original book structure, synchronization of encodings and declarations, translated table-of-contents and chapter-title synchronization, horizontal/vertical layout switching, removal of forced fonts and font sizes, body paragraph presets, local link repair, image compression and WebP conversion with reference updates, bilingual EPUBs, language and book-title metadata management, series volume recognition and consistent naming, series metadata and automatic batch compilation, automatic TXT chapter detection and EPUB conversion, and Japanese-to-Chinese quotation mark normalization. Export settings can be adjusted and the book re-exported from the translation cache. Also included are a batch ebook series compilation script (`Tools/Ebook/批量电子书整合.py`) and game text extraction tools (`Tools/StevExtraction`).

### Manga translation workspace

1. Open **Manga**, download the `ainiee-manga` extension and select **Enable extension**. Create a volume, choose the source and target languages and add your pages.
2. Choose **Traditional translation** to recognize text, review the dialogue and fit the lettering to each balloon. Compare the original, clean plate and translated page side by side. Double-click a text box to edit it.
3. Save and compose the page, then accept the candidate after review. Once every page has been accepted or marked as text-free, select **Export CBZ**.

The extension uses separate `.amproj` projects. Open projects from the former built-in editor in a version that still includes it.

### Live Translation and Offline Video

- **Live translation**: Captures system audio or audio from a selected application's process tree (Windows can capture only the chosen application or game without audio from other programs; macOS uses a native helper). After speech segmentation and local model recognition and translation, subtitles appear in a floating window. Includes a streamer glossary and a separate private two-way text translation window.
- **Offline video**: Automatically extracts and denoises audio, recognizes speech, and organizes subtitle timing. Local models and cloud APIs can be combined, with FFmpeg producing MKV files with soft subtitles or MP4 files with burned-in subtitles.

### Automation and External Integration

- **Queues, scheduling, and folder watching**: Supports task queues (pending tasks can still be edited while the queue is running), Cron schedules, and automatic folder watching. New files are queued once writes have stabilized, with series volume ordering supported.
- **MCP / Skills / Docker**: Supports an MCP Server (stdio / streamable-http / SSE) and Skills HTTP/CLI services. Translation inference can be delegated to external AI clients while AiNiee handles file reading, validation, and atomic write-back. For container deployment, see `Tools/Docker/Dockerfile`.

---

## Common Command-Line Operations

In addition to the interactive menus, all core tasks can be run directly from the command line for scripting and automation:

```bash
# Translate a file or folder, specify output and languages, and resume automatically
uv run ainiee_cli.py translate INPUT_PATH -o OUTPUT_PATH -s Japanese -t Chinese --resume --yes

# Polish only / translate and polish / export only from cache (no model calls)
uv run ainiee_cli.py polish INPUT_PATH --yes
uv run ainiee_cli.py all_in_one INPUT_PATH --yes
uv run ainiee_cli.py export INPUT_PATH --yes

# Open live translation or offline video translation directly
uv run ainiee_cli.py live
uv run ainiee_cli.py video

# Start an MCP Server or Skills service
uv run ainiee_cli.py mcp --mcp-transport stdio
uv run ainiee_cli.py --skills
python Tools/Skills/cli.py list
```

Run `uv run ainiee_cli.py --help` to view all command-line options.

---

## Supported File Formats

| Category | Formats | Notes |
| :--- | :--- | :--- |
| Plain text | `.txt`, `.md` | Extracts and writes back line by line; Markdown automatically skips image-only lines and reference definitions |
| Ebooks | `.epub` | Parses internal structure and navigation, then writes translations back |
| Office documents | `.docx`, `.pptx` | Extracts and writes back text nodes or text-box paragraphs; PPTX does not recognize text inside images, and some mixed formatting within paragraphs is simplified |
| Spreadsheets | `.csv`, `.xlsx` | CSV is read and written directly; XLSX is split into CSV files for translation and then reassembled. Complex formulas and formatting are not preserved; use it for simple text tables |
| Subtitles and lyrics | `.srt`, `.vtt`, `.ass`, `.lrc` | Preserves timing and style tags, replacing only the text |
| Localization projects | `.po`, `.json` | PO currently handles singular entries; JSON automatically recognizes structures such as i18next, Paratranz, and MTool |
| Game projects | Ren'Py, Translator++, VNText | Format-specific extraction and write-back |
| PDF | `.pdf` | Uses BabelDOC for paragraph extraction and layout write-back; results for scanned documents depend on OCR conditions |
| Legacy Office | `.doc`, `.ppt`, etc. | Windows only; requires Microsoft Word installed locally |
| Other ebooks | `.mobi`, `.azw3`, `.fb2`, etc. | Requires Calibre to be installed and enabled; files are converted for processing and converted back afterward |

---

## Notes

1. **Video translation scope**: The offline video workflow currently processes speech in the audio track only; it does not recognize text embedded in video frames. Automatic term extraction for long videos currently sends the entire transcript to the model in one request (budget-based splitting has not yet been implemented). For very long videos, supply a glossary manually or use a model with a long context window.
2. **Manga privacy.** Local OCR, cleanup and lettering run on your device. A remote translation service receives the dialogue and context you authorize. Cloud image processing may also send page images.
3. **Remote access security**: The web dashboard listens on the local loopback address by default. Its built-in session checks mainly prevent cross-site misuse of local endpoints; they are not a multi-user account and permissions system. For remote access, use a trusted private network or place a reverse proxy with access authentication in front of it.

---

## References and Acknowledgments

- [AiNiee](https://github.com/NEKOparapa/AiNiee): This project is built on its core translation logic. Thanks to the original author NEKOparapa and all contributors.
- [manga-translator-ui](https://github.com/hgmzhn/manga-translator-ui) ([Gitee mirror](https://gitee.com/hgmzhn/manga-translator-ui)): A reference for the automated manga pipeline, stage separation, and runtime asset organization.
- [Koharu](https://github.com/koharu-rs/koharu) provides the HighRes layout detection model and inspired our manga project, layer, text block editing, and manual refinement workflows.

Source attribution and acknowledgments will continue to be retained. References and reuse follow the respective projects' open-source licenses.

---

## License

This project is open source under the GNU Affero General Public License v3.0 (AGPL-3.0). See the `LICENSE` file in the repository root for details.

---

## Support AiNiee-Next

If AiNiee-Next has been useful to you, you can support its continued development and maintenance through [Afdian](https://ifdian.net/a/Next_ZhiXie) or the donation QR code below. Supporters will be added to the project acknowledgments. Thank you for every contribution.

<div align="center">
  <img src="Images/赞赏码.png" alt="Donation QR code" width="320">
</div>

---

<div align="center">
  Made by ShadowLoveElysia
  <br>
  Based on the original work by NEKOparapa
</div>

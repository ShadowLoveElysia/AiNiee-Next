"""
导出流程模块
从 ainiee_cli.py 分离
"""
import glob
import os
import subprocess

from rich.console import Console
from rich.panel import Panel
from rich.prompt import Prompt, IntPrompt, Confirm


console = Console()


class ExportFlow:
    """缓存导出流程。"""

    def __init__(self, host, output_console=None):
        self.host = host
        self.console = output_console or console

    @property
    def i18n(self):
        return self.host.i18n

    @staticmethod
    def _is_proofread_cache(cache_path):
        return os.path.basename(cache_path) == "AinieeCacheData_proofread.json"

    @staticmethod
    def _normalize_ai_proofread_status_for_export(project):
        """兼容旧版AI校对缓存，避免AI_PROOFREAD状态被部分Writer跳过。"""
        from ModuleFolders.Infrastructure.Cache.CacheItem import TranslationStatus

        for item in project.items_iter():
            if item.translation_status != TranslationStatus.AI_PROOFREAD:
                continue
            if item.translated_text and item.translated_text.strip():
                item.polished_text = ""
                item.translation_status = TranslationStatus.TRANSLATED
            elif item.polished_text and item.polished_text.strip():
                item.translation_status = TranslationStatus.POLISHED

    def run_export_only(self, target_path=None, non_interactive=False, strict_export=None, glossary_impact=None, glossary_impact_suggestions=False, export_format=None, *, destination_path=None, source_path=None):
        from ModuleFolders.Infrastructure.Cache.CacheManager import CacheManager

        if target_path is None:
            target_path = self._select_target_path()
            if not target_path:
                return

        target_path = os.path.abspath(os.path.expanduser(str(target_path).strip().strip('"').strip("'")))
        selected_cache = self._cache_path_from_input(target_path)

        if selected_cache:
            cache_path = selected_cache
            output_path = os.path.dirname(os.path.dirname(cache_path))
            target_path = source_path or self._infer_source_target(output_path)
            if not target_path and not glossary_impact:
                self.console.print(
                    f"[red]Unable to locate the original input for cache: {cache_path}[/red]"
                )
                return 1
        elif os.path.isdir(target_path):
            target_path = self._maybe_switch_to_single_file(target_path)

        if not (selected_cache and glossary_impact) and not os.path.exists(target_path):
            self.console.print(f"[red]Error: Input path '{target_path}' not found.[/red]")
            return 1

        if not selected_cache:
            abs_input = os.path.abspath(target_path)
            parent_dir = os.path.dirname(abs_input)
            base_name = os.path.basename(abs_input)
            if os.path.isfile(target_path):
                base_name = os.path.splitext(base_name)[0]
            output_path = os.path.join(parent_dir, f"{base_name}_AiNiee_Output")

            cache_path = os.path.join(output_path, "cache", "AinieeCacheData.json")
            proofread_cache_path = os.path.join(output_path, "cache", "AinieeCacheData_proofread.json")
            cache_path = self._resolve_cache_path(
                cache_path,
                proofread_cache_path,
                non_interactive,
            )
        else:
            # A directly selected cache file is already resolved above. Keep the
            # proofread choice disabled because the user's selection is explicit.
            proofread_cache_path = os.path.join(
                output_path, "cache", "AinieeCacheData_proofread.json"
            )
        if not cache_path:
            return 1 if non_interactive else 0

        try:
            if destination_path is not None:
                output_path = os.path.abspath(destination_path)
                os.makedirs(output_path, exist_ok=False)
            with self.console.status(f"[cyan]{self.i18n.get('msg_export_started')}[/cyan]"):
                if hasattr(self.host.cache_manager, "flush_pending_save"):
                    self.host.cache_manager.flush_pending_save()
                project = CacheManager.read_from_file(cache_path)
                if glossary_impact:
                    from ModuleFolders.Service.GlossaryAnalysis.GlossaryImpact import write_glossary_impact
                    report_path = write_glossary_impact(project, *glossary_impact, output_path)
                    self.console.print(f"Glossary impact: {report_path}")
                    if glossary_impact_suggestions:
                        import json
                        from ModuleFolders.Infrastructure.TaskConfig.TaskConfig import TaskConfig
                        from ModuleFolders.Infrastructure.TaskConfig.TaskType import TaskType
                        from ModuleFolders.Service.GlossaryAnalysis.GlossaryImpact import generate_impact_suggestions
                        from pathlib import Path
                        config = TaskConfig()
                        config.load_config_from_dict(self.host.config)
                        config.prepare_for_translation(TaskType.TRANSLATION)
                        result = generate_impact_suggestions(
                            project, json.loads(Path(report_path).read_text(encoding="utf-8")),
                            glossary_impact[1], config, output_path,
                        )
                        self.console.print(f"Review suggestions generated: {result['suggestions']}; cache unchanged")
                    return 0
                if self._is_proofread_cache(cache_path):
                    self._normalize_ai_proofread_status_for_export(project)
                self.host.task_executor.config.initialize(self.host.config)
                config = self.host.task_executor.config
                output_config = {
                    "strict_export": bool(getattr(config, "strict_export", False)) if strict_export is None else strict_export,
                    "translated_suffix": config.output_filename_suffix,
                    "bilingual_suffix": "_bilingual",
                    "bilingual_order": config.bilingual_text_order,
                    "epub_layout_mode": getattr(config, "epub_layout_mode", "off"),
                    "sync_metadata_title": bool(
                        self.host.config.get("sync_export_metadata_title", False)
                    ),
                }
                self.host.file_outputer.output_translated_content(
                    project,
                    output_path,
                    target_path,
                    output_config,
                    config,
                )
                if os.path.isdir(target_path) and self.host.config.get("enable_batch_auto_merge_ebook", False):
                    merge = getattr(self.host, "_auto_merge_batch_ebooks", None)
                    if merge:
                        merge(output_path, output_path, os.path.basename(target_path) + "_AiNiee_Merged",
                              allow_non_series_prompt=not non_interactive)
                self._convert_output_format(output_path, target_path, non_interactive, export_format)

            self.console.print(f"\n[green]✓ {self.i18n.get('msg_export_completed')}[/green]")
            self.console.print(f"[dim]Output: {output_path}[/dim]")
        except Exception as exc:
            self.console.print(f"[red]Export Error: {exc}[/red]")
            return 1

        if not non_interactive:
            Prompt.ask(f"\n{self.i18n.get('msg_press_enter')}")
        return 0

    @staticmethod
    def _cache_path_from_input(path):
        """Return a selected cache file path, or None for normal input paths."""
        if not os.path.isfile(path):
            return None
        name = os.path.basename(path).lower()
        if name not in {"ainieecachedata.json", "ainieecachedata_proofread.json"}:
            return None
        if os.path.basename(os.path.dirname(path)).lower() != "cache":
            return None
        return path

    def _infer_source_target(self, output_path):
        """Find the source file/directory associated with an output directory."""
        configured = self.host.config.get("label_input_path")
        if configured and os.path.exists(configured):
            configured = os.path.abspath(os.path.expanduser(str(configured)))
            if os.path.dirname(configured) == os.path.dirname(output_path):
                return configured

        output_name = os.path.basename(os.path.normpath(output_path))
        suffix = "_AiNiee_Output"
        if not output_name.endswith(suffix):
            return None
        source_name = output_name[: -len(suffix)]
        parent = os.path.dirname(output_path)

        directory_candidate = os.path.join(parent, source_name)
        if os.path.isdir(directory_candidate):
            return directory_candidate

        # Match a source file with the same stem (e.g. book.epub -> book_AiNiee_Output).
        try:
            for entry in os.scandir(parent):
                if not entry.is_file():
                    continue
                if os.path.splitext(entry.name)[0] == source_name:
                    return entry.path
        except OSError:
            return None
        return None

    def _convert_output_format(self, output_path, target_path, non_interactive, export_format=None):
        """Apply the configured ebook format conversion after cache export."""
        settings = self.host.config
        if export_format is None and (not settings.get("enable_post_conversion", False) or not settings.get(
            "enable_export_post_conversion", False
        )):
            return

        ebook_exts = {".epub", ".mobi", ".azw3", ".fb2", ".txt", ".docx", ".pdf", ".htmlz", ".kepub"}
        input_ext = os.path.splitext(target_path)[1].lower() if os.path.isfile(target_path) else ""
        if input_ext not in ebook_exts and not os.path.isdir(target_path):
            return

        if export_format is not None:
            target_format = export_format
        elif settings.get("fixed_output_format_switch", False):
            target_format = str(settings.get("fixed_output_format", "epub")).strip().lower()
        elif non_interactive:
            return
        else:
            self.console.print(f"\n[cyan]{self.i18n.get('msg_format_conversion_hint')}[/cyan]")
            formats = ["epub", "mobi", "azw3", "fb2", "pdf", "txt", "docx", "htmlz"]
            for index, fmt in enumerate(formats, 1):
                self.console.print(f"  [cyan]{index}.[/] {fmt.upper()}")
            self.console.print(f"  [dim]0.[/] {self.i18n.get('opt_none')}")
            choice = IntPrompt.ask(
                self.i18n.get("prompt_select_output_format"),
                choices=[str(index) for index in range(len(formats) + 1)],
                default=0,
                show_choices=False,
            )
            if choice == 0:
                return
            target_format = formats[choice - 1]

        if not target_format or target_format == "epub":
            return
        epub_files = [name for name in os.listdir(output_path) if name.lower().endswith(".epub")]
        if not epub_files:
            return

        from ModuleFolders.UserInterface.UIHelpers import ensure_calibre_available

        language = getattr(self.host, "current_lang", None) or settings.get("interface_language", "en")
        calibre_path = ensure_calibre_available(language, interactive=not non_interactive)
        if not calibre_path:
            if export_format is not None:
                raise RuntimeError("Requested ebook conversion requires Calibre")
            self.console.print("[dim]Format conversion skipped: Calibre unavailable.[/dim]")
            return
        for epub_name in epub_files:
            src_path = os.path.join(output_path, epub_name)
            dst_path = os.path.splitext(src_path)[0] + f".{target_format}"
            try:
                result = subprocess.run(
                    [calibre_path, src_path, dst_path],
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=300,
                )
                if result.returncode == 0:
                    self.console.print(f"[green]✓ Converted: {os.path.basename(dst_path)}[/green]")
                else:
                    if export_format is not None:
                        raise RuntimeError("Requested ebook conversion failed")
                    detail = (result.stderr or result.stdout or "").strip()[:200]
                    self.console.print(f"[yellow]Conversion warning: {detail}[/yellow]")
            except Exception as exc:
                if export_format is not None:
                    raise RuntimeError("Requested ebook conversion failed") from exc
                self.console.print(f"[yellow]Conversion error: {exc}[/yellow]")

    def _select_target_path(self):
        last_path = self.host.config.get("label_input_path")
        can_resume = last_path and os.path.exists(last_path)

        self.console.clear()
        menu_text = f"1. {self.i18n.get('mode_single_file')}\n2. {self.i18n.get('mode_batch_folder')}"
        if can_resume:
            short_path = last_path if len(last_path) < 40 else "..." + last_path[-37:]
            menu_text += f"\n3. {self.i18n.get('mode_resume').format(short_path)}"

        self.console.print(Panel(menu_text, title=f"[bold]{self.i18n.get('menu_export_only')}[/bold]", expand=False))

        choices = ["0", "1", "2"]
        if can_resume:
            choices.append("3")

        prompt_txt = self.i18n.get("prompt_select").strip().rstrip(":").rstrip("：")
        choice = IntPrompt.ask(f"\n{prompt_txt}", choices=choices, show_choices=False)
        if choice == 0:
            return None
        if choice == 3:
            return last_path

        is_file_mode = choice == 1
        start_path = self.host.config.get("label_input_path", ".")
        if is_file_mode and os.path.isfile(start_path):
            start_path = os.path.dirname(start_path)

        return self.host.file_selector.select_path(
            start_path=start_path,
            select_file=is_file_mode,
            select_dir=not is_file_mode,
        )

    def _maybe_switch_to_single_file(self, target_path):
        candidates = []
        for ext in ("*.txt", "*.epub"):
            candidates.extend(glob.glob(os.path.join(target_path, ext)))

        if len(candidates) != 1:
            return target_path

        file_name = os.path.basename(candidates[0])
        if Confirm.ask(
            f"\n[cyan]Found a single file '{file_name}' in this directory. Search for cache based on this file instead of the folder?[/cyan]",
            default=True,
        ):
            target_path = candidates[0]
            self.console.print(f"[dim]Switched target to file: {target_path}[/dim]")
        return target_path

    def _resolve_cache_path(self, cache_path, proofread_cache_path, non_interactive):
        while not os.path.exists(cache_path):
            self.console.print(f"\n[yellow]Cache not found at default path: {cache_path}[/yellow]")
            if non_interactive:
                self.console.print("[red]Aborting in non-interactive mode.[/red]")
                return None

            output_path = Prompt.ask(self.i18n.get("msg_enter_output_path")).strip().strip('"').strip("'")
            if output_path.lower() == "q":
                return None
            output_path = os.path.abspath(os.path.expanduser(output_path))
            selected_cache = self._cache_path_from_input(output_path)
            if selected_cache:
                return selected_cache
            # Accept either the project output directory or its cache directory.
            if os.path.basename(os.path.normpath(output_path)).lower() == "cache":
                output_path = os.path.dirname(output_path)
            cache_path = os.path.join(output_path, "cache", "AinieeCacheData.json")
            proofread_cache_path = os.path.join(output_path, "cache", "AinieeCacheData_proofread.json")

        if os.path.exists(proofread_cache_path) and not non_interactive:
            self.console.print("\n[cyan]检测到AI校对版本的cache文件[/cyan]")
            self.console.print("  [1] 使用原始翻译版本")
            self.console.print("  [2] 使用AI校对版本 (推荐)")
            cache_choice = IntPrompt.ask("请选择", choices=["1", "2"], default=2, show_choices=False)
            if cache_choice == 2:
                self.console.print("[green]将使用AI校对版本导出[/green]")
                return proofread_cache_path

        return cache_path

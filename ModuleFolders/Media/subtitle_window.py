"""Shared native subtitle rendering, independent of capture and model controllers."""
from __future__ import annotations

from collections import deque
import os
from pathlib import Path
import sys
from types import SimpleNamespace

from ModuleFolders.Media.session_history import MAX_IN_MEMORY_CAPTIONS


SUBTITLE_STYLE_FIELDS = frozenset({"opacity", "font_size", "font_family", "font_bold", "translation_color",
    "source_color", "background_color", "stroke_width", "stroke_color", "show_source", "width", "height"})
STYLE_VARIABLE_NAMES = {"width": "overlay_width", "height": "overlay_height"}


class SubtitleWindowMixin:
    """Render subtitle layers for either a desktop controller or a presentation-only host."""

    def initialize_subtitle_settings(self):
        from ModuleFolders.Media.preferences import DEFAULTS

        for key in sorted(SUBTITLE_STYLE_FIELDS | {"locked", "topmost"}):
            value = DEFAULTS[key]
            if isinstance(value, bool):
                variable = self.tk.BooleanVar
            elif isinstance(value, int):
                variable = self.tk.IntVar
            else:
                variable = self.tk.StringVar
            setattr(self, STYLE_VARIABLE_NAMES.get(key, key), variable(master=self.root, value=value))
        self._fit_after = None
        self._subtitle_style_error = None

    def _keep_controls_accessible(self):
        """Controller subclasses may keep their own controls above the caption layers."""
        return

    def _set_topmost_control(self, enabled):
        button = getattr(self, "topmost_button", None)
        if button is not None:
            button.configure(state="normal" if enabled else "disabled")

    def _notify_subtitle_state(self):
        return

    def create_subtitle_windows(self, *, visible=True):
        tk = self.tk
        self.background = tk.Toplevel(self.root)
        self.background.title(self.t("subtitle_title") + " Background")
        self.background.overrideredirect(True)
        self.background.configure(bg="#101827")
        self.background.withdraw()
        self.overlay = tk.Toplevel(self.root)
        self.overlay.withdraw()
        self.overlay.overrideredirect(True)
        self.overlay.title(self.t("subtitle_title"))
        screen_width = self.root.winfo_screenwidth()
        screen_height = self.root.winfo_screenheight()
        width = min(900, max(360, screen_width - 80))
        self.overlay.geometry(f"{width}x240+{max(0, (screen_width - width) // 2)}+{max(0, screen_height - 340)}")
        self.overlay.minsize(360, 120)
        self._transparent_color = "systemTransparent" if self.is_macos else "#010203" if os.name == "nt" else "#101827"
        self.overlay.configure(bg=self._transparent_color)
        if os.name == "nt":
            self.overlay.attributes("-transparentcolor", self._transparent_color)
        elif self.is_macos:
            self.overlay.attributes("-transparent", True)
        else:
            if getattr(self, "lock_button", None) is not None:
                self.lock_button.configure(state="disabled")
        self.overlay.protocol("WM_DELETE_WINDOW", self.hide_overlay)
        self.overlay.bind("<Escape>", lambda _: self.hide_overlay())
        self.background.bind("<Escape>", lambda _: self.hide_overlay())
        self.overlay.bind("<Map>", lambda event: self.root.after_idle(self.apply_appearance)
                          if event.widget is self.overlay else None)
        self.overlay.bind("<Unmap>", lambda _: self.background.withdraw())
        self.overlay.bind("<Configure>", self._resize)
        self.overlay_status = tk.Label(self.overlay, text=self.t("waiting"), bg="#101827", fg="#b6c7df",
                                       anchor="w", font=(self.ui_font, 10))
        from ModuleFolders.Media.caption_viewport import CaptionViewport
        self.caption_viewport = CaptionViewport(self.overlay, bg=self._transparent_color)
        self.caption_viewport.pack(fill="both", expand=True, padx=8, pady=8)
        from ModuleFolders.Media.outlined_text import OutlinedText
        self.translation_label = OutlinedText(self.caption_viewport.current_frame, text=self.t("placeholder"), bg=self._transparent_color,
                                         fg="#ffffff", justify="left", anchor="w", wraplength=840)
        self.translation_label.pack(fill="both", expand=True, padx=20, pady=4)
        self.source_label = OutlinedText(self.caption_viewport.current_frame, bg=self._transparent_color, fg="#c8d4e5", justify="left", anchor="w", wraplength=840)
        self._drag_origin = None
        for widget in (self.overlay, self.background, self.caption_viewport,
                       self.caption_viewport.current_frame, self.translation_label, self.source_label):
            widget.bind("<ButtonPress-1>", self._begin_drag)
            widget.bind("<B1-Motion>", self._drag)
            widget.bind("<ButtonRelease-1>", lambda _: setattr(self, "_drag_origin", None))
        for window in (self.overlay, self.background):
            window.bind("<MouseWheel>", self._scroll_captions)
            window.bind("<Button-4>", self._scroll_captions)
            window.bind("<Button-5>", self._scroll_captions)
            window.bind("<Prior>", lambda event: self._scroll_captions(event, -self.caption_viewport.winfo_height()))
            window.bind("<Next>", lambda event: self._scroll_captions(event, self.caption_viewport.winfo_height()))
            window.bind("<End>", self._show_latest_caption)
        self.background.bind("<Configure>", self._round_layers)
        self.overlay_width.set(min(self.overlay_width.get(), max(360, screen_width - 80)))
        self.overlay_height.set(min(self.overlay_height.get(), max(120, screen_height - 120)))
        if self.is_macos:
            self.overlay_height.set(min(self.overlay_height.get(), max(120, screen_height // 3)))
        self.reset_overlay_position()
        self.apply_appearance()
        if visible:
            self.show_overlay()

    def render_caption_stack(self, source: str, translation: str, *, final: bool = False):
        captions = list(self.history.captions)
        if final and captions:
            captions.pop()
        self.caption_viewport.set_history(captions)
        if not captions and not source and not translation:
            translation = self.t("placeholder")
        self.translation_label.configure(text=translation)
        self.source_label.configure(text=source)
        if self._fit_after is None:
            self._fit_after = self.root.after_idle(self.fit_caption_history)

    def fit_caption_history(self):
        self._fit_after = None
        if self.closed:
            return
        if self.translation_label.winfo_width() <= 1:
            return
        required = self.translation_label.winfo_reqheight() + 12
        if self.show_source.get():
            required += self.source_label.winfo_reqheight() + 14
        height = min(max(required, getattr(self, "_overlay_base_height", 240)),
                     1000, max(120, self.root.winfo_screenheight() - 120))
        if height != self.overlay.winfo_height():
            self.overlay_height.set(height)
            self.resize_overlay(automatic=True)

    def _resize(self, event) -> None:
        if event.widget is self.overlay:
            width = max(280, event.width - 56)
            self.source_label.configure(wraplength=width)
            self.translation_label.configure(wraplength=width)
            self._sync_layers()
            self._round_layers()
            if width != getattr(self, "_last_wrap_width", None):
                self._last_wrap_width = width
                if self._fit_after is None:
                    self._fit_after = self.root.after_idle(self.fit_caption_history)

    def _round_layers(self, event=None):
        from ModuleFolders.Media.window_effects import set_rounded_corners
        for window in (self.background, self.overlay):
            try:
                set_rounded_corners(window, 18)
            except (self.tk.TclError, OSError, RuntimeError):
                pass

    def _scroll_captions(self, event, pixels=None):
        if self.locked.get() or self.opacity.get() < 10:
            return "break"
        if pixels is None:
            button = getattr(event, "num", None)
            if button in (4, 5):
                pixels = -48 if button == 4 else 48
            else:
                delta = getattr(event, "delta", 0)
                pixels = -delta * 4 if self.is_macos else -delta / 120 * 48
        self.caption_viewport.scroll(pixels)
        return "break"

    def _show_latest_caption(self, event=None):
        if not self.locked.get() and self.opacity.get() >= 10:
            self.caption_viewport.show_latest()
        return "break"

    def _sync_layers(self) -> None:
        if self.closed or not hasattr(self, "background"):
            return
        if self.overlay.state() == "withdrawn":
            self.background.withdraw()
            return
        self.background.geometry(self.overlay.geometry())
        if self.opacity.get() == 0:
            self.background.withdraw()
            self.overlay.lift()
            return
        self.background.deiconify()
        self.overlay.lift(self.background)

    def hide_overlay(self) -> None:
        self.overlay.withdraw()
        self.background.withdraw()
        self._keep_controls_accessible()
        self._notify_subtitle_state()

    def resize_overlay(self, *, automatic=False) -> None:
        if not hasattr(self, "overlay"):
            return
        try:
            width = max(360, min(2400, self.overlay_width.get()))
            height = max(120, min(1000, self.overlay_height.get()))
        except (ValueError, self.tk.TclError):
            return
        self.overlay_width.set(width)
        self.overlay_height.set(height)
        if not automatic:
            self._overlay_base_height = height
        self.overlay.geometry(f"{width}x{height}")

    def reset_overlay_position(self) -> None:
        if not hasattr(self, "overlay"):
            return
        self.resize_overlay()
        width = self.overlay_width.get()
        height = self.overlay_height.get()
        x = max(0, (self.root.winfo_screenwidth() - width) // 2)
        y = max(0, self.root.winfo_screenheight() - height - 100)
        self.overlay.geometry(f"+{x}+{y}")

    def _begin_drag(self, event) -> None:
        if self.locked.get():
            self._drag_origin = None
            return
        self._drag_origin = (event.x_root, event.y_root, self.overlay.winfo_x(), self.overlay.winfo_y())
        self.overlay.focus_set()

    def _drag(self, event) -> None:
        if self._drag_origin and not self.locked.get():
            px, py, x, y = self._drag_origin
            x, y = x + event.x_root - px, y + event.y_root - py
            self.overlay.geometry(f"{x:+d}{y:+d}")

    def apply_appearance(self) -> None:
        if not hasattr(self, "overlay"):
            return
        from ModuleFolders.Media.window_effects import set_mouse_passthrough
        self._subtitle_style_error = None
        try:
            # Separate native layers keep glyphs opaque while the panel fades.
            self.overlay.attributes("-alpha", 1.0)
            self.background.attributes("-alpha", max(1 / 255, self.opacity.get() / 100))
            topmost = self.locked.get() or self.topmost.get()
            self.background.attributes("-topmost", topmost)
            self.overlay.attributes("-topmost", topmost)
            self._drag_origin = None
            self._set_topmost_control(not self.locked.get())
            self._sync_layers()
            self.root.update_idletasks()
            self._round_layers()
            for window in (self.background, self.overlay):
                set_mouse_passthrough(window, self.locked.get() or (self.is_macos and window is self.background))
            self._keep_controls_accessible()
        except (self.tk.TclError, OSError, RuntimeError) as error:
            self._subtitle_style_error = type(error).__name__
            if self.locked.get():
                self.locked.set(False)
                self._set_topmost_control(True)
                for window in (self.background, self.overlay):
                    try:
                        set_mouse_passthrough(window, self.is_macos and window is self.background)
                        window.attributes("-topmost", self.topmost.get())
                    except (self.tk.TclError, OSError, RuntimeError):
                        pass
            self.status.set(self.t("unsupported_window"))
        if os.name == "nt":
            used_colors = {self.root.winfo_rgb(self.translation_color.get()), self.root.winfo_rgb(self.source_color.get()),
                           self.root.winfo_rgb(self.stroke_color.get())}
            key = next(color for color in ("#010203", "#020304", "#030405", "#040506")
                       if self.root.winfo_rgb(color) not in used_colors)
            self._transparent_color = key
            self.overlay.attributes("-transparentcolor", key)
            self.overlay.configure(bg=key)
        self.background.configure(bg=self.background_color.get())
        self.translation_label.configure(
            font=(self.font_family.get(), self.font_size.get(), "bold" if self.font_bold.get() else "normal"),
            fg=self.translation_color.get(), bg=self._transparent_color)
        self.source_label.configure(font=(self.font_family.get(), max(12, self.font_size.get() - 8)),
                                    fg=self.source_color.get(), bg=self._transparent_color)
        for label in (self.translation_label, self.source_label):
            label.configure(stroke_width=self.stroke_width.get(), stroke_color=self.stroke_color.get())
        self.caption_viewport.set_appearance(
            background=self._transparent_color,
            translation_font=self.translation_label.cget("font"), source_font=self.source_label.cget("font"),
            translation_color=self.translation_color.get(), source_color=self.source_color.get(),
            stroke_width=self.stroke_width.get(), stroke_color=self.stroke_color.get(), show_source=self.show_source.get())
        if self.locked.get() or self.opacity.get() < 10:
            self.caption_viewport.show_latest()
        if self.show_source.get():
            self.source_label.pack(fill="x", padx=20, pady=(2, 12))
        else:
            self.source_label.pack_forget()
        self.refresh_caption_history()

    def show_overlay(self) -> None:
        self.overlay.deiconify()
        self._sync_layers()
        self.overlay.lift()
        self._keep_controls_accessible()
        self._notify_subtitle_state()


class NativeSubtitleWindow(SubtitleWindowMixin):
    """A presentation-only Tk host with no capture, model, or controller widgets."""

    def __init__(self, *, on_state=None, on_error=None):
        import tkinter as tk
        from ModuleFolders.UserInterface.LanguageCatalog import (
            I18NLoader, detect_system_language, load_saved_interface_language,
        )

        self.tk = tk
        self.closed = False
        self.is_macos = sys.platform == "darwin"
        self.ui_font = "Helvetica Neue" if self.is_macos else "Segoe UI"
        self._on_state = on_state
        self._on_error = on_error
        self._subtitle_error = None
        project_root = Path(__file__).resolve().parents[2]
        self.language = load_saved_interface_language(project_root) or detect_system_language()
        self.i18n = I18NLoader(project_root, self.language)
        self.root = tk.Tk()
        self.root.withdraw()
        self.root.report_callback_exception = self._callback_exception
        self.root.protocol("WM_DELETE_WINDOW", self.hide_overlay)
        self.root.bind("<Escape>", lambda _: self.hide_overlay())
        self.status = tk.StringVar(master=self.root, value="")
        self.source_text = self.translation_text = ""
        self.history = SimpleNamespace(captions=deque(maxlen=MAX_IN_MEMORY_CAPTIONS))
        self.initialize_subtitle_settings()
        self.create_subtitle_windows(visible=False)

    def t(self, key, **values):
        return self.i18n.get("media_" + key).format(**values)

    def _notify_subtitle_state(self):
        if self._on_state is not None and not self.closed:
            self._on_state(self.state_snapshot())

    def refresh_caption_history(self):
        last = self.history.captions[-1] if self.history.captions else {}
        final = bool(last) and last.get("source_text") == self.source_text and last.get("translated_text") == self.translation_text
        self.render_caption_stack(self.source_text, self.translation_text, final=final)

    def set_history(self, items):
        self.history.captions.clear()
        self.history.captions.extend(items[-MAX_IN_MEMORY_CAPTIONS:])
        last = self.history.captions[-1] if self.history.captions else {}
        self.source_text = last.get("source_text") or ""
        self.translation_text = last.get("translated_text") or ""
        self.render_caption_stack(self.source_text, self.translation_text, final=bool(last))

    def accept_caption(self, event):
        kind = event.get("type")
        if kind in {"transcript", "partial", "caption"}:
            self.source_text = event.get("source_text") or ""
            self.translation_text = event.get("translated_text") or (self.t("translating") if kind == "transcript" else "")
            if kind == "caption":
                self.history.captions.append({"source_text": self.source_text, "translated_text": self.translation_text})
            self.render_caption_stack(self.source_text, self.translation_text, final=kind == "caption")
        elif kind == "ready":
            self.source_text = ""
            self.translation_text = self.t("play_audio")
            self.render_caption_stack("", self.translation_text)

    def configure_overlay(self, command):
        style = command.get("style", {})
        for key, value in style.items():
            if key in SUBTITLE_STYLE_FIELDS:
                getattr(self, STYLE_VARIABLE_NAMES.get(key, key)).set(value)
        for key in ("locked", "topmost"):
            if key in command:
                getattr(self, key).set(command[key])
        if {"width", "height"}.intersection(style):
            self.resize_overlay()
        if command.get("reset_position"):
            self.reset_overlay_position()
        self.apply_appearance()
        if self._subtitle_style_error:
            raise RuntimeError("Native subtitle appearance is unavailable")
        if command.get("visible") is True:
            self.show_overlay()
        elif command.get("visible") is False:
            self.hide_overlay()

    def state_snapshot(self):
        style = {key: getattr(self, STYLE_VARIABLE_NAMES.get(key, key)).get() for key in SUBTITLE_STYLE_FIELDS}
        style["height"] = getattr(self, "_overlay_base_height", style["height"])
        return {"status": "closed" if self.closed else "running", "visible": not self.closed and self.overlay.state() != "withdrawn",
                "locked": not self.closed and self.locked.get(), "topmost": self.topmost.get(),
                "error": self._subtitle_error, "style": style}

    def _callback_exception(self, error_type, _error, _traceback):
        self.fail(error_type)

    def fail(self, error_type):
        if self.closed:
            return
        self._subtitle_error = f"Native subtitle window failed ({error_type.__name__})"
        if self._on_error is not None:
            self._on_error(self._subtitle_error)
        self.close()

    def close(self):
        if self.closed:
            return
        self.closed = True
        from ModuleFolders.Media.window_effects import set_mouse_passthrough

        self.locked.set(False)
        for window in (self.background, self.overlay):
            try:
                set_mouse_passthrough(window, False)
                window.withdraw()
            except (self.tk.TclError, OSError, RuntimeError) as error:
                self._subtitle_error = self._subtitle_error or f"Native subtitle cleanup failed ({type(error).__name__})"
        if self._fit_after is not None:
            self.root.after_cancel(self._fit_after)
            self._fit_after = None
        self.root.destroy()

    def run(self):
        try:
            self.root.mainloop()
        finally:
            self.close()

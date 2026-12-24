"""Local text-only translation using the existing media GGUF catalog and llama.cpp process."""

import os
from pathlib import Path

from ModuleFolders.Media.contracts import TranslationContext
from ModuleFolders.Media.gguf_backend import GgufTranslator
from ModuleFolders.Media.model_catalog import get_model
from ModuleFolders.Media.preferences import read_preferences


class LocalTranslator:
    def __init__(self, key, root=None):
        from ainiee_manga.planning import digest

        self.model = model = get_model(key)
        self.path = Path(root or read_preferences()["model_root"]) / model.directory / model.filename
        if model.backend != "gguf" or not self.path.is_file():
            raise ValueError(f"请先在本地模型管理中安装 {model.name}，或指定 --model-root")
        self.rules = digest(["manga-gguf", model.repo, model.revision, model.filename])
        self.engine = None
        self.glossary=[]
        self.references=[]

    def _open(self, device):
        return GgufTranslator(
            self.path, family=self.model.key, device=device, max_new_tokens=512, context_size=4096
        )

    def translate(self, project, transcript, previous, rules_digest):
        from ainiee_manga.errors import DomainError
        from ainiee_manga.models import PageScript, ScriptItem

        context = [
            TranslationContext(it.source_text, it.target_text) for page in previous for it in page.items
        ]
        context.extend(TranslationContext(row[1],row[2]) for row in self.references[:4])
        items = []
        try:
            if self.engine is None and os.environ.get("AINIEE_MANGA_DEVICE") != "cpu":
                try:
                    self.engine = self._open("cuda:0")
                except (RuntimeError, ImportError, OSError, ValueError, AssertionError):
                    self.engine = None
            if self.engine is None:
                self.engine = self._open("cpu")
            for line in transcript.items:

                def translate_line():
                    return self.engine.translate(
                        line.source_text,
                        source_lang=project.source_language,
                        target_lang=project.target_language,
                        context=context[-4:]+[TranslationContext(src,dst) for src,dst,_ in self.glossary if src in line.source_text][:8],
                    )

                try:
                    target = translate_line()
                except (RuntimeError, OSError):
                    if self.engine.backend == "cpu":
                        raise
                    self.close()
                    self.engine = self._open("cpu")
                    target = translate_line()
                items.append(ScriptItem(**line.model_dump(), target_text=target))
                context.append(TranslationContext(line.source_text, target))
            return PageScript(
                page_id=transcript.page_id,
                source_sha256=transcript.source_sha256,
                page_summary=transcript.page_summary,
                rules_digest=rules_digest,
                items=items,
            )
        except (ValueError, OSError, RuntimeError, ImportError) as exc:
            raise DomainError(
                "LOCAL_TRANSLATION_FAILED", "Check the GGUF model and llama.cpp runtime"
            ) from exc

    def close(self):
        if self.engine:
            self.engine.close()
            self.engine = None

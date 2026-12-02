"""Prepare intermediate source formats for the existing text readers."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from ModuleFolders.Infrastructure.TaskConfig.ConfigRegistry import get_default_value

EBOOK_CONVERTER = Path("Tools", "Ebook", "批量电子书整合.py")
XLSX_CONVERTER = Path("Tools", "Converters", "xlsx_converter.py")


class SourceConversionError(ValueError):
    pass


def conversion_format(path: Path, config: dict) -> str | None:
    extension = path.suffix.lower()
    if extension in config.get("xlsx_middleware_exts", get_default_value("xlsx_middleware_exts")):
        return "csv"
    if (config.get("enable_calibre_middleware", get_default_value("enable_calibre_middleware"))
            and extension in config.get("calibre_middleware_exts", get_default_value("calibre_middleware_exts"))):
        return "epub"
    return None


def prepare_source(path: str, output: str, config: dict, *, project_root: str, language="en",
                   interactive=False, announce=None) -> tuple[str, str | None]:
    source = Path(path)
    conversion = conversion_format(source, config)
    if not conversion:
        return path, None

    root = Path(project_root)
    to_csv = conversion == "csv"
    temporary = Path(output) / ("temp_xlsx_conv" if to_csv else "temp_conv")
    if temporary.is_symlink():
        raise SourceConversionError("Conversion directory must not be a symbolic link")
    existing = temporary / f"{source.stem}.{conversion}"
    metadata_name = "xlsx_metadata.json"
    if to_csv:
        if (temporary / metadata_name).is_file() and any(temporary.glob("*.csv")):
            if announce:
                announce("msg_xlsx_reuse", source.name)
            return str(temporary), conversion
    else:
        if existing.is_file() and existing.stat().st_size:
            if announce:
                announce("msg_epub_reuse", existing.name)
            return str(existing), conversion
        from ModuleFolders.UserInterface.UIHelpers import ensure_calibre_available

        if not ensure_calibre_available(language, interactive=interactive):
            raise SourceConversionError("Calibre is required for this input format")

    temporary.parent.mkdir(parents=True, exist_ok=True)
    if announce:
        announce("msg_xlsx_conv_start" if to_csv else "msg_epub_conv_start", source.suffix.lower())
    with TemporaryDirectory(prefix=f".{temporary.name}-", dir=temporary.parent) as work_dir:
        staging = Path(work_dir)
        if to_csv:
            script = root / XLSX_CONVERTER
            args = ["-i", path, "-o", work_dir, "-m", "to_csv", "--ainiee"]
        else:
            script = root / EBOOK_CONVERTER
            args = ["-p", path, "-f", "1", "-m", "novel", "-op", work_dir, "-o", source.stem, "--AiNiee"]
        try:
            subprocess.run(["uv", "run", str(script), *args], capture_output=True, check=True)
        except (OSError, subprocess.CalledProcessError) as exc:
            raise SourceConversionError(f"Input conversion to {conversion.upper()} failed") from exc
        converted = sorted(file for file in staging.glob(f"*.{conversion}") if file.is_file() and file.stat().st_size)
        if not converted or (to_csv and not (staging / metadata_name).is_file()):
            raise SourceConversionError(f"Input conversion produced no usable {conversion.upper()} files")
        temporary.mkdir(exist_ok=True)
        if to_csv:
            for file in [*converted, staging / metadata_name]:
                file.replace(temporary / file.name)
        else:
            preferred = staging / existing.name
            (preferred if preferred in converted else converted[0]).replace(existing)
    result = temporary if to_csv else existing
    if announce:
        announce("msg_xlsx_conv_success" if to_csv else "msg_epub_conv_success", len(converted) if to_csv else result.name)
    return str(result), conversion

"""Bounded local provider images, re-encoded before browser delivery."""
from io import BytesIO
from functools import lru_cache
import hashlib
import os
from pathlib import Path
import re
import tempfile
import warnings

from .local_images import ImageTooLarge, read_local_image


PROJECT_ROOT = Path(__file__).resolve().parents[3]
BUILTIN_LOGO_ROOT = PROJECT_ROOT / "Resource/platforms/Icon"
UPLOADED_LOGO_ROOT = PROJECT_ROOT / "Resource/provider_logos"
MAX_LOGO_BYTES = 2_000_000
MAX_LOGO_PIXELS = 16_000_000
_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico"}
_IMAGE_FORMATS = {"PNG", "JPEG", "WEBP", "GIF", "ICO"}


class LogoTooLarge(ValueError):
    pass


def _builtin_paths():
    try:
        stamp = BUILTIN_LOGO_ROOT.stat().st_mtime_ns
    except FileNotFoundError:
        return {}
    return _scan_builtin_paths(str(BUILTIN_LOGO_ROOT), stamp)


@lru_cache(maxsize=8)
def _scan_builtin_paths(root, stamp):
    result = {}
    with os.scandir(root) as entries:
        for entry in entries:
            path = Path(entry.path)
            if (path.stem != "Zoom-In-Page--Streamline-Ultimate" and path.suffix.lower() in _IMAGE_EXTENSIONS
                    and re.fullmatch(r"[A-Za-z0-9_-]+", path.stem) and entry.is_file(follow_symlinks=False)):
                result[path.stem] = path
    return result


def logo_path(identifier):
    if re.fullmatch(r"uploaded:[a-f0-9]{64}", identifier):
        path = UPLOADED_LOGO_ROOT / f"{identifier.split(':', 1)[1]}.png"
    else:
        path = _builtin_paths().get(identifier)
    if path is None or not path.is_file() or path.is_symlink():
        raise FileNotFoundError("Provider logo does not exist")
    return path


def logo_record(identifier, name=None):
    return {"id": identifier, "name": name or identifier, "url": f"/api/providers/logos/{identifier}"}


def logo_catalog():
    records = [logo_record(name) for name in sorted(_builtin_paths())]
    if UPLOADED_LOGO_ROOT.is_dir():
        records.extend(logo_record(f"uploaded:{path.stem}", "Uploaded logo")
                       for path in sorted(UPLOADED_LOGO_ROOT.glob("*.png"))
                       if re.fullmatch(r"[a-f0-9]{64}", path.stem) and path.is_file() and not path.is_symlink())
    return records


def store_logo(data):
    from PIL import Image, UnidentifiedImageError
    if len(data) > MAX_LOGO_BYTES:
        raise LogoTooLarge("Logo exceeds the 2 MB limit")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as source:
                if source.format not in _IMAGE_FORMATS:
                    raise ValueError("Use a PNG, JPEG, WebP, GIF or ICO image")
                if source.width * source.height > MAX_LOGO_PIXELS:
                    raise LogoTooLarge("Logo dimensions are too large")
                source.seek(0)
                source.load()
                converted = source.convert("RGBA")
                converted.thumbnail((512, 512))
                clean = Image.new("RGBA", converted.size)
                clean.paste(converted)
                output = BytesIO()
                clean.save(output, format="PNG")
                encoded = output.getvalue()
    except (UnidentifiedImageError, OSError, Image.DecompressionBombWarning, Image.DecompressionBombError) as exc:
        raise ValueError("Invalid or unsupported logo image") from exc
    digest = hashlib.sha256(encoded).hexdigest()
    UPLOADED_LOGO_ROOT.mkdir(parents=True, exist_ok=True)
    path = UPLOADED_LOGO_ROOT / f"{digest}.png"
    if path.is_symlink():
        raise ValueError("Invalid logo storage entry")
    if not path.exists():
        descriptor, temporary = tempfile.mkstemp(prefix=".logo-", dir=UPLOADED_LOGO_ROOT)
        try:
            with os.fdopen(descriptor, "wb") as target:
                target.write(encoded)
            os.replace(temporary, path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
    return logo_record(f"uploaded:{digest}", "Uploaded logo")


def import_logo_path(value):
    try:
        data = read_local_image(value, _IMAGE_EXTENSIONS, MAX_LOGO_BYTES)
    except ImageTooLarge:
        raise LogoTooLarge("Logo exceeds the 2 MB limit") from None
    return store_logo(data)

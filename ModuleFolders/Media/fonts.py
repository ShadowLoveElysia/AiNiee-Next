"""Installed font families usable by the host's desktop subtitle window."""
from functools import lru_cache
from pathlib import Path
import struct


def _collection_faces(path: Path) -> int:
    with path.open("rb") as stream:
        header = stream.read(12)
    if header[:4] != b"ttcf":
        return 1
    if len(header) != 12:
        return 0
    return min(struct.unpack(">I", header[8:12])[0], 256)


@lru_cache(maxsize=1)
def installed_font_families() -> tuple[str, ...]:
    from PIL import ImageFont
    from ModuleFolders.MangaCore.render.font import list_font_catalog

    families: dict[str, str] = {}
    for entry in list_font_catalog():
        if entry.source != "system" or not entry.available:
            continue
        path = Path(entry.path_or_url)
        try:
            faces = _collection_faces(path)
        except OSError:
            continue
        # Collections may contain distinct families such as YaHei and YaHei UI.
        for index in range(faces):
            try:
                family = ImageFont.truetype(str(path), size=12, index=index).getname()[0].strip()
            except (OSError, ValueError):
                continue
            if family and not family.startswith("@"):
                families.setdefault(family.casefold(), family)
    if not families:
        raise RuntimeError("No installed font families were found")
    return tuple(sorted(families.values(), key=str.casefold))

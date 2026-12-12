"""Bounded reads of regular image files selected on the local host."""
import os
from pathlib import Path, PureWindowsPath
import stat

PROJECT_ROOT = Path(__file__).resolve().parents[3]


class ImageTooLarge(ValueError):
    pass


def read_local_image(value: str, extensions: set[str], limit: int) -> bytes:
    if "\x00" in value or value.replace("/", "\\").startswith(("\\\\", "\\??\\")):
        raise ValueError("Choose a local image file")
    path = Path(value).expanduser()
    if ".." in path.parts or (os.name == "nt" and any(":" in part for part in path.parts[1:])):
        raise ValueError("Choose a regular local image file")
    if not path.is_absolute():
        path = PROJECT_ROOT / path
    if path.suffix.lower() not in extensions or (os.name == "nt" and PureWindowsPath(path).is_reserved()):
        raise ValueError("Choose a supported image file")
    if any(part.is_symlink() or getattr(part, "is_junction", lambda: False)() for part in (path, *path.parents)):
        raise ValueError("Choose a regular local image file")
    metadata = path.stat()
    if not stat.S_ISREG(metadata.st_mode):
        raise ValueError("Choose a regular image file")
    if metadata.st_size > limit:
        raise ImageTooLarge("Image exceeds size limit")
    descriptor = os.open(path, os.O_RDONLY | getattr(os, "O_NONBLOCK", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0))
    try:
        opened = os.fstat(descriptor)
        if not stat.S_ISREG(opened.st_mode) or (opened.st_ino, opened.st_dev) != (metadata.st_ino, metadata.st_dev):
            raise ValueError("Image file changed; select it again")
        with os.fdopen(descriptor, "rb", closefd=False) as source:
            data = source.read(limit + 1)
            if len(data) > limit:
                raise ImageTooLarge("Image exceeds size limit")
            return data
    finally:
        os.close(descriptor)

"""Windows-compatible member paths shared by desktop and source update bundles."""
from pathlib import PurePosixPath, PureWindowsPath


def iter_member_paths(entries):
    seen = set()
    for entry in entries:
        path = PurePosixPath(entry.filename.replace('\\', '/'))
        parts = path.parts
        if path.is_absolute() or not parts or '..' in parts or any(
            ':' in part or part.endswith((' ', '.')) or PureWindowsPath(part).is_reserved() for part in parts
        ):
            raise ValueError('The update archive contains an invalid Windows path')
        normalized = '/'.join(parts).casefold()
        if normalized in seen:
            raise ValueError('The update archive contains duplicate paths')
        seen.add(normalized)
        yield entry, parts

"""Shared upload naming and streamed staging for single files and bulk source imports."""
import os
from pathlib import Path


def upload_name(value):
    filename = Path((value or "").replace("\\", "/")).name
    if not filename or filename in {".", ".."} or any(char in filename for char in ("\0", ":")):
        raise ValueError("Invalid file name")
    return filename


async def write_upload(file, destination, maximum_bytes=None):
    total = 0
    with Path(destination).open("xb") as output:
        while chunk := await file.read(1024 * 1024):
            total += len(chunk)
            if maximum_bytes is not None and total > maximum_bytes:
                raise ValueError("Upload batch exceeds the size limit")
            output.write(chunk)
        output.flush()
        os.fsync(output.fileno())
    return total

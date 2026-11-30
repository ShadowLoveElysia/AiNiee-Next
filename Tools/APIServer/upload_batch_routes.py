"""Atomic bulk imports retain each source file and do not replace existing staged files."""
import os
from pathlib import Path
import tempfile
import uuid

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from pydantic import BaseModel
from ModuleFolders.Service.TaskRuntime.upload_staging import upload_name, write_upload
from Tools.APIServer.provider_routes import _web_caller
from Tools.APIServer.responses import ERROR_RESPONSES

router = APIRouter(prefix="/api/files", tags=["files"])
MAX_BATCH_BYTES = 512 * 1024 * 1024


class BatchFile(BaseModel):
    path: str
    name: str
    size: int


@router.post("/upload-batch", response_model=list[BatchFile], responses=ERROR_RESPONSES,
             openapi_extra={"x-allowed-channels": ["web"]})
async def upload_batch(request: Request, files: list[UploadFile] = File(...)):
    from Tools.APIServer import application
    _web_caller(request)
    if not 1 <= len(files) <= 100:
        raise HTTPException(422, "Import 1 to 100 files per batch")
    try:
        names = [upload_name(file.filename) for file in files]
    except ValueError as exc:
        raise HTTPException(400, "Invalid uploaded file name") from exc
    async with application._upload_lock():
        root = Path(application.UPDATETEMP_PATH).resolve() / "batches"
        root.mkdir(parents=True, exist_ok=True)
        if root.is_symlink() or getattr(os.path, "isjunction", lambda _path: False)(root):
            raise HTTPException(409, "The batch staging directory must be a regular directory")
        destination = root / uuid.uuid4().hex
        try:
            with tempfile.TemporaryDirectory(prefix=".batch-", dir=root) as temporary:
                staging = Path(temporary)
                remaining = MAX_BATCH_BYTES
                result = []
                for file, original in zip(files, names):
                    name = original
                    if (staging / name).exists():
                        name = f"{Path(name).stem}-{uuid.uuid4().hex[:12]}{Path(name).suffix}"
                    size = await write_upload(file, staging / name, remaining)
                    remaining -= size
                    result.append({"path": str(destination / name), "name": original, "size": size})
                os.replace(staging, destination)
            return result
        except ValueError as exc:
            raise HTTPException(413, "The upload batch exceeds 512 MB") from exc
        except OSError as exc:
            raise HTTPException(503, "The upload batch could not be staged") from exc
        finally:
            for file in files:
                await file.close()

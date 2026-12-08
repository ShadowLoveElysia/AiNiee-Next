type DroppedFileSource = { entry: FileSystemEntry } | { file: File };

/** Capture browser drag data while the drop event still permits access. */
export function captureDroppedFiles(transfer: DataTransfer): DroppedFileSource[] {
  const fallback = [...transfer.files];
  const sources: DroppedFileSource[] = [];
  for (const item of transfer.items) {
    let entry: FileSystemEntry | null | undefined;
    try { entry = item.webkitGetAsEntry?.(); }
    catch (failure) {
      const file = item.getAsFile?.();
      if (!file) throw failure;
      sources.push({ file }); continue;
    }
    const file = entry?.isDirectory ? null : item.getAsFile?.();
    if (file) sources.push({ file });
    else if (entry) sources.push({ entry });
  }
  return sources.length ? sources : fallback.map((file) => ({ file }));
}

/** Expand browser directory drops without assuming that client paths exist on the server. */
export async function droppedFiles(transfer: DataTransfer | DroppedFileSource[], maximum = 100, signal?: AbortSignal): Promise<File[]> {
  signal?.throwIfAborted();
  const roots = Array.isArray(transfer) ? transfer : captureDroppedFiles(transfer);
  const files: File[] = [];
  const add = (file: File) => {
    signal?.throwIfAborted();
    files.push(file);
    if (files.length > maximum) throw new Error('limit');
  };
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    signal?.throwIfAborted();
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      add(file);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        signal?.throwIfAborted();
        if (!batch.length) break;
        for (const child of batch) await walk(child);
      }
    }
  };
  for (const source of roots) {
    if ('file' in source) add(source.file);
    else await walk(source.entry);
  }
  return files;
}

/** Expand browser directory drops without assuming that client paths exist on the server. */
export async function droppedFiles(transfer: DataTransfer, maximum = 100, signal?: AbortSignal): Promise<File[]> {
  signal?.throwIfAborted();
  const roots = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter((entry): entry is FileSystemEntry => !!entry);
  if (!roots.length) {
    if (transfer.files.length > maximum) throw new Error('limit');
    return [...transfer.files];
  }
  const files: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    signal?.throwIfAborted();
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      signal?.throwIfAborted();
      files.push(file);
      if (files.length > maximum) throw new Error('limit');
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
  for (const root of roots) await walk(root);
  return files;
}

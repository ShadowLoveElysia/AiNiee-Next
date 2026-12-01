function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function volumeRanges(values: number[]): string {
  const sorted = [...new Set(values)].sort((a, b) => a - b), ranges: string[] = [];
  for (let index = 0; index < sorted.length; index++) {
    const start = sorted[index]; let end = start;
    while (sorted[index + 1] === end + 1) end = sorted[++index];
    ranges.push(start === end ? String(start) : `${start}-${end}`);
  }
  return ranges.join(' ');
}

export function batchDescription(value: unknown): { name: string; batchId: string; count: number } | undefined {
  const data = record(value), raw = data.children ?? data.books;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const groups = new Map<string, number[]>();
  for (const value of raw) {
    const book = record(value);
    const path = typeof book.input_path === 'string' ? book.input_path : typeof book.name === 'string' ? book.name : '';
    const series = typeof book.series === 'string' && book.series.trim() ? book.series.trim() : path.split(/[\\/]/).pop() || '—';
    const volumes = groups.get(series) || [];
    if (typeof book.volume === 'number' && Number.isInteger(book.volume) && book.volume > 0) volumes.push(book.volume);
    groups.set(series, volumes);
  }
  return { name: [...groups].map(([series, volumes]) => `${series}${volumes.length ? ' ' + volumeRanges(volumes) : ''}`).join(' · '),
    batchId: String(data.batch_id || data.task_id || ''), count: raw.length };
}

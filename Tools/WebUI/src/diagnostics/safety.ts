/** Request bodies and full logs never enter the diagnostic incident store. */
export function sanitizeDiagnosticText(value: string, maxLength = 1600): string {
  const raw = String(value);
  const bounded = raw.length > 20_000 ? raw.slice(0, 10_000) + '\n[…]\n' + raw.slice(-10_000) : raw;
  const cleaned = bounded
    .replace(/\b(Bearer|Basic)\s+\S+/gi, '$1 [REDACTED]')
    .replace(/(["']?(?:api[_-]?key|access[_-]?key|secret[_-]?key|token|password|authorization)["']?\s*[:=]\s*)["']?[^\s,"';}]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk-|AIza)[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
    .replace(/https?:\/\/[^\s<>"']+/gi, (url) => {
      try { const parsed = new URL(url); return parsed.origin + parsed.pathname; } catch { return '[URL]'; }
    })
    .replace(/\b[A-Za-z]:[\\/][^\r\n"'<>|]*/g, '[PATH]')
    .replace(/\/(?:home|Users|mnt|tmp|var)\/[^\r\n"'<>]*/g, '[PATH]')
    .split('\n').map((line) => /^\s*at(?:\s|$)/.test(line) ? line
      : line.replace(/(["'\x60])(?:\\.|(?!\1)[^\r\n])*?\1/g, '$1[VALUE]$1')).join('\n');
  if (cleaned.length <= maxLength) return cleaned;
  const first = Math.floor((maxLength - 5) / 2);
  return cleaned.slice(0, first) + '\n[…]\n' + cleaned.slice(-(maxLength - first - 5));
}

export function diagnosticEndpoint(value = ''): string {
  return value.split(/[?#]/)[0].slice(0, 180);
}


export function diagnosticId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index++) bytes[index] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' + hex.slice(16, 20) + '-' + hex.slice(20);
}

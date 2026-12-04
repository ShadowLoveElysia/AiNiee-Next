"""Reduce diagnostic material to code evidence without exporting document text or credentials."""
from __future__ import annotations

import re
from urllib.parse import unquote

from ModuleFolders.Infrastructure.SensitiveData import split_sensitive_data


def _secrets(config):
    pending = [split_sensitive_data(config)[1]]
    values = set()
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            pending.extend(value.values())
        elif isinstance(value, (tuple, list)):
            pending.extend(value)
        elif isinstance(value, str) and value:
            values.add(value)
            values.update(item.strip() for item in value.split(',') if item.strip())
    return sorted(values, key=len, reverse=True)


def safe_text(value, config, *, limit=6000, quoted_values=False):
    text = str(value or '')
    for secret in _secrets(config):
        text = text.replace(secret, '[REDACTED]')
        text = text.replace(unquote(secret), '[REDACTED]')
    text = re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]', '', text)
    text = re.sub(r'(?i)\b(?:bearer|basic)\s+[A-Za-z0-9._~+/=-]+', '[REDACTED]', text)
    text = re.sub(r'(?i)(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|secret|authorization)\s*[=:]\s*[^\s,;]+', '[REDACTED]', text)
    text = re.sub(r'\bsk-[A-Za-z0-9_-]{8,}', '[REDACTED]', text)
    text = re.sub(r'(?i)(?:https?|wss?)://[^\s<>\"]+', '[URL]', text)
    text = re.sub(r'(?i)\b[A-Z]:[\\/][^\r\n\"<>]*', '[PATH]', text)
    text = re.sub(r'\\\\[^\r\n\"<>]+', '[PATH]', text)
    text = re.sub(r'(?<![\w:])/(?:[^\s/\"<>]+/)+[^\s\"<>]*', '[PATH]', text)
    text = re.sub(r'\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b', '[EMAIL]', text)
    if quoted_values:
        text = re.sub(r'''(['"])(?:\\.|(?!\1)[^\\\r\n])*\1''', '[VALUE]', text)
    text = ''.join(ch for ch in text if ch in '\n\t' or ord(ch) >= 32)
    return text[:limit]


def error_evidence(error_text, config, *, automatic=False):
    """Keep exception names and code frames; drop source lines and arbitrary log bodies."""
    lines = []
    for raw in str(error_text).splitlines():
        line = raw.strip()
        if re.match(r'^(?:Traceback|During handling|The above exception)', line):
            lines.append(line[:180])
            continue
        frame = re.match(r'^File [\'\"](.+?)[\'\"], line (\d+)(?:, in ([\w<>.]+))?', line)
        if frame:
            basename = re.split(r'[\\/]', frame[1])[-1]
            lines.append(f'File {basename[:100]}, line {frame[2]}, in {frame[3] or "unknown"}')
            continue
        if re.match(r'^(?:at |[\w$.<>]+@)', line):
            lines.append(safe_text(line, config, limit=240, quoted_values=True))
            continue
        exception = re.match(r'^(?:[\w.]*?(?:Error|Exception|Failure|Fault)|KeyboardInterrupt|SystemExit)(?::|$)', line)
        if exception:
            value = exception.group(0).rstrip(':') if automatic else line
            lines.append(safe_text(value, config, limit=700, quoted_values=True))
    return '\n'.join(lines) or 'Application operation failed; unstructured details were omitted.'


def safe_document(value, config):
    if isinstance(value, dict):
        return {key: safe_document(item, config) for key, item in value.items()}
    if isinstance(value, list):
        return [safe_document(item, config) for item in value]
    if isinstance(value, str):
        return safe_text(value, config)
    return value

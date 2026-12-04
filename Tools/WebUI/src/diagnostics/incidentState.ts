import { diagnosticBusy, type DiagnosticIncident, type DiagnosticInput } from './contracts';
import { diagnosticEndpoint, diagnosticId, sanitizeDiagnosticText } from './safety';

export function normalizeInput(input: DiagnosticInput): DiagnosticInput {
  return {
    code: String(input.code || 'UnexpectedError').replace(/[^\w.:-]/g, '').slice(0, 100),
    source: input.source,
    message: sanitizeDiagnosticText(input.message),
    path: diagnosticEndpoint(input.path),
    taskId: input.taskId?.slice(0, 160),
    stage: input.stage?.replace(/[^\w.:-]/g, '').slice(0, 80),
    blocking: input.blocking === true,
    runtimeId: input.runtimeId?.slice(0, 160),
    workspaceId: input.workspaceId?.slice(0, 160),
    evidence: input.evidence?.slice(0, 8).map((item) => sanitizeDiagnosticText(item, 400)),
    affectedIds: [...new Set(input.affectedIds || [])].slice(0, 100).map((item) => item.replace(/[^\w.:-]/g, '').slice(0, 160)),
  };
}

export function incidentKey(input: DiagnosticInput): string {
  return JSON.stringify([input.runtimeId || '', input.workspaceId || '', input.source, input.code, input.taskId || '', input.stage || '', diagnosticEndpoint(input.path),
    input.message.replace(/\b\d+\b/g, '#')]);
}

export function recordIncident(current: DiagnosticIncident[], raw: DiagnosticInput, now = Date.now()) {
  const input = normalizeInput(raw);
  const key = incidentKey(input);
  const existing = current.find((item) => item.key === key && !item.archived);
  if (existing) {
    const incident = { ...existing, lastSeen: now, occurrences: existing.occurrences + 1,
      input: { ...existing.input, blocking: existing.input.blocking || input.blocking,
        evidence: [...new Set([...(existing.input.evidence || []), ...(input.evidence || [])])].slice(0, 8),
        affectedIds: [...new Set([...(existing.input.affectedIds || []), ...(input.affectedIds || [])])].slice(0, 100) } };
    return { incidents: current.map((item) => item.id === incident.id ? incident : item), incident, isNew: false };
  }
  const incident: DiagnosticIncident = {
    id: diagnosticId(), key, input, firstSeen: now, lastSeen: now, occurrences: 1,
    status: 'detected', userNote: '', automaticAttempted: false, archived: false,
  };
  const candidates = [...current, incident];
  if (candidates.length > 20) {
    const oldest = candidates.findIndex((item) => item.id !== incident.id && !diagnosticBusy(item));
    if (oldest < 0) return { incidents: current, incident: current[current.length - 1], isNew: false };
    candidates.splice(oldest, 1);
  }
  return { incidents: candidates, incident, isNew: true };
}

export function shouldObserveApiError(error: { status: number; code?: string; source?: string; issues?: unknown[] }, path: string): boolean {
  if (/^\/(?:api\/)?(?:system\/diagnostics|jobs)(?:\/|$)/.test(diagnosticEndpoint(path))) return false;
  if (error.issues?.length || /abort|cancel|timeout|network|connection|rate.?limit|auth|validation|ssl|HTTP(?:Status)?Error|APIStatusError|ServiceUnavailableError|InternalServerError|JobConflict/i.test(error.code || '')) return false;
  if (error.source === 'application' && error.code) return true;
  if ([401, 403, 408, 422, 429].includes(error.status) || error.status >= 500) return false;
  if (/network|upstream|connection|authentication/i.test(error.source || '')) return false;
  return !!error.code && !/^(http[_-]?\d+|request[_-]?failed)$/i.test(error.code);
}


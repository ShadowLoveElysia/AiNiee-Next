import type { DiagnosticIncident } from './contracts';
import { sanitizeDiagnosticText } from './safety';

export function diagnosticReport(incident: DiagnosticIncident): string {
  const clean = (value: unknown): unknown => {
    if (typeof value === 'string') return sanitizeDiagnosticText(value, 4000);
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
    return value;
  };
  return JSON.stringify(clean({
    format: 'ainiee-diagnostic-v1', incident_id: incident.id,
    first_seen: new Date(incident.firstSeen).toISOString(), last_seen: new Date(incident.lastSeen).toISOString(),
    occurrences: incident.occurrences, status: incident.status, input: incident.input,
    analysis: incident.result, local_analysis: incident.localResult,
    job_id: incident.jobId, request_id: incident.requestId, stale: incident.stale === true, analysis_error: incident.error,
  }), null, 2);
}


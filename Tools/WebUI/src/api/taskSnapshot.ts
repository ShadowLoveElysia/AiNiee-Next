import type { RuntimeIdentity, TaskStatus } from './contracts';

export interface TaskSnapshot { runtime: RuntimeIdentity; status: TaskStatus }
export const LOG_LIMIT = 500;
export const CHART_LIMIT = 60;

export function sameRun(previous: TaskSnapshot | undefined, runtime: RuntimeIdentity, status: TaskStatus): boolean {
  return !!previous && previous.runtime.runtime_id === runtime.runtime_id
    && previous.runtime.workspace_id === runtime.workspace_id && previous.status.task_id === status.task_id;
}

export function mergeSnapshot(previous: TaskSnapshot | undefined, runtime: RuntimeIdentity, status: TaskStatus): TaskSnapshot {
  const prior = sameRun(previous, runtime, status) ? previous?.status : undefined;
  const logs = mergeSequence(status.cursors_reset.logs ? [] : prior?.logs, status.logs, LOG_LIMIT);
  const chart = mergeSequence(status.cursors_reset.chart ? [] : prior?.chart_data, status.chart_data, CHART_LIMIT);
  const comparison = status.comparison ?? (status.cursors_reset.comparison ? null : prior?.comparison ?? null);
  return { runtime, status: { ...status, logs, chart_data: chart, comparison } };
}

function mergeSequence<T extends { seq: number }>(previous: T[] = [], updates: T[] = [], limit: number) {
  const merged = new Map(previous.map((entry) => [entry.seq, entry]));
  updates.forEach((entry) => merged.set(entry.seq, entry));
  return [...merged.values()].sort((a, b) => a.seq - b.seq).slice(-limit);
}

export function pollDelay(running: boolean, hidden: boolean, failures: number): number {
  const normal = hidden ? 15000 : running ? 1000 : 5000;
  return Math.min(60000, normal * 2 ** Math.min(failures, 6));
}

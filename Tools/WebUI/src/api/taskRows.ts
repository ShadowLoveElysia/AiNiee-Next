import type { QueueItem } from './contracts';
import type { ObservedTask } from './sessionTasks';
import type { TaskSnapshot } from './taskSnapshot';
import type { ExecutionRecord } from './taskRecords';
import { batchDescription } from './batchLabel';

export interface TaskRow {
  isBatch?: boolean;
  batchId?: string;
  key: string;
  taskId: string;
  name: string;
  inputPath?: string;
  outputPath?: string | null;
  profile?: string | null;
  sourceLanguage?: string | null;
  targetLanguage?: string | null;
  taskType?: string;
  status: string;
  snapshot?: TaskSnapshot;
  queueItem?: QueueItem;
  queueIndex?: number;
  stale: boolean;
  execution?: ExecutionRecord;
}

const terminal = new Set(['completed', 'failed', 'error', 'stopped', 'cancelled', 'interrupted', 'partial', 'partial_failed', 'partial_failure', 'polished']);
export const isTerminalStatus = (status: string) => terminal.has(status);

function observedRow(task: ObservedTask): TaskRow {
  const request = task.request;
  const currentFile = task.snapshot?.status.stats.currentFile;
  const input = request?.input_path || (currentFile && currentFile !== 'N/A' ? currentFile : undefined);
  return {
    key: task.key, taskId: task.taskId, name: input || task.taskId,
    inputPath: input, outputPath: request?.output_path, profile: request?.profile,
    sourceLanguage: request?.source_lang, targetLanguage: request?.target_lang,
    taskType: request?.task_type || task.snapshot?.status.task_type || (task.queueRun ? 'queue' : undefined),
    status: task.status, snapshot: task.snapshot, stale: !task.current && !isTerminalStatus(task.status),
  };
}

export function buildTaskRows(queue: QueueItem[] | undefined, observed: readonly ObservedTask[], snapshot?: TaskSnapshot, records: ExecutionRecord[] = []): { active: TaskRow[]; history: TaskRow[] } {
  const active: TaskRow[] = [];
  const history: TaskRow[] = [];
  const used = new Set<string>();
  for (const [index, item] of (queue || []).entries()) {
    const record = observed.find((task) => task.taskId === item.task_id && (!task.runtime || !snapshot
      || (task.runtime.runtime_id === snapshot.runtime.runtime_id && task.runtime.workspace_id === snapshot.runtime.workspace_id)));
    if (record) used.add(record.key);
    const row: TaskRow = {
      key: `queue:${item.task_id}`, taskId: item.task_id, name: item.input_path,
      inputPath: item.input_path, outputPath: item.output_path, profile: item.profile,
      sourceLanguage: item.source_lang, targetLanguage: item.target_lang, taskType: item.task_type,
      status: record?.current ? record.status : item.status,
      snapshot: record?.snapshot, queueItem: item, queueIndex: index, stale: false,
    };
    (isTerminalStatus(row.status) ? history : active).push(row);
  }
  for (const task of observed) {
    if (used.has(task.key)) continue;
    const row = observedRow(task);
    // Queue worker status represents the whole run; its live stop control remains in the header.
    if (task.queueRun && !isTerminalStatus(task.status) && queue?.length) continue;
    (isTerminalStatus(task.status) || !task.current ? history : active).push(row);
  }
  const ids = new Set([...active, ...history].map((row) => row.taskId));
  for (const record of records) {
    const known = [...active, ...history].find((row) => row.taskId === record.task_id);
    if (known) {
      known.execution = record; known.outputPath ||= record.output_path;
      known.inputPath = record.input_path; known.name = record.input_path; known.profile ||= record.profile;
      continue;
    }
    if (ids.has(record.task_id) || !record.input_path) continue;
    ids.add(record.task_id);
    const row: TaskRow = { key: `record:${record.task_id}`, taskId: record.task_id, name: record.input_path,
      inputPath: record.input_path, outputPath: record.output_path, profile: record.profile,
      sourceLanguage: record.source_lang, targetLanguage: record.target_lang, taskType: record.task_type,
      status: record.status, stale: false, execution: record };
    (isTerminalStatus(row.status) ? history : active).unshift(row);
  }
  for (const row of [...active, ...history]) {
    const batch = batchDescription(row.queueItem?.batch) || batchDescription(row.execution?.batch_snapshot)
      || batchDescription(row.execution) || batchDescription(row.snapshot?.status.batch);
    if (batch) { row.isBatch = true; row.batchId = batch.batchId || row.taskId; row.name = batch.name; row.taskType = 'batch'; }
  }
  return { active, history: history.reverse() };
}

import { ApiClient } from './client';
import type { BatchPreflight, BatchRequest } from './batchContracts';
import type { SuccessResponse, TaskStart } from './contracts';

export function previewBatch(api: ApiClient, body: BatchRequest, signal?: AbortSignal) {
  return api.request<BatchPreflight>('/task/batch/preflight', { method: 'POST', body, signal, timeout: 30000 });
}

export function batchResumeRequest(api: ApiClient, taskId: string) {
  return api.request<{ batch_id: string; request: BatchRequest }>(`/task/batch/${encodeURIComponent(taskId)}/resume`, { timeout: 30000 });
}

export function submitBatch(api: ApiClient, body: BatchRequest, destination: 'run' | 'queue', signal?: AbortSignal, target?: { taskId: string; revision: string }) {
  const path = destination === 'run' ? '/task/batch/start' : target ? `/queue/${encodeURIComponent(target.taskId)}?expected_revision=${encodeURIComponent(target.revision)}` : '/queue';
  return api.request<TaskStart | SuccessResponse>(path, {
    method: target && destination === 'queue' ? 'PUT' : 'POST', body: destination === 'run' ? body : { task_type: body.task_type, batch: body }, signal, timeout: 30000,
  });
}

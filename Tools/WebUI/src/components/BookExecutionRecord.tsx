import type { BatchBookStatus } from '../api/batchStatus';
import { getIntlLocale, t } from '../i18n';

export function BookExecutionRecord({ book }: { book: BatchBookStatus }) {
  const format = new Intl.NumberFormat(getIntlLocale(), { maximumFractionDigits: 1 });
  const time = (value?: number) => value ? new Date(value * 1000).toLocaleString(getIntlLocale(), { hour12: false }) : '—';
  const phase = (value: string) => t(`gui.tasks.type.${value === 'translation' ? 'translate' : value}`);
  return <div className="batch-execution-record">
    <dl className="batch-record-summary">
      <div><dt>{t('gui.batch.board.progress')}</dt><dd>{format.format(book.metrics.progress)}%</dd></div>
      <div><dt>{t('gui.batch.board.work')}</dt><dd>{format.format(book.metrics.completedWork)} / {format.format(book.metrics.totalWork)}</dd></div>
      <div><dt>{t('gui.batch.board.successful_requests')}</dt><dd>{format.format(book.metrics.successfulRequests)}</dd></div>
      <div><dt>{t('gui.batch.board.failed_requests')}</dt><dd>{format.format(book.metrics.failedRequests)}</dd></div>
      <div><dt>{t('gui.batch.board.tokens')}</dt><dd>{format.format(book.metrics.totalTokens)}</dd></div>
      <div><dt>{t('gui.batch.board.phase', { phase: phase(book.phase) })}</dt><dd>{t(`gui.tasks.status.${book.status}`)}</dd></div>
      {book.startedAt && <div><dt>{t('gui.batch.board.started')}</dt><dd>{time(book.startedAt)}</dd></div>}
      {book.finishedAt && <div><dt>{t('gui.batch.board.finished')}</dt><dd>{time(book.finishedAt)}</dd></div>}
    </dl>
    {book.stages.length > 0 && <ol className="batch-record-stages">{book.stages.map(stage => <li key={stage.phase}>
      <strong>{phase(stage.phase)}</strong> · {t(`gui.tasks.status.${stage.status}`)} · {format.format(stage.completed)} / {format.format(stage.total)}
      <div className="muted">{t('gui.batch.board.stage_summary', { success: format.format(stage.successes), failure: format.format(stage.failures), tokens: format.format(stage.tokens) })}</div>
    </li>)}</ol>}
    {book.history.length > 0 && <ol className="batch-record-events">{book.history.map((event, index) => <li key={index}>
      <time>{time(event.timestamp)}</time>{phase(event.phase)} · {t(`gui.tasks.status.${event.status}`)}{event.message && <p>{event.message}</p>}
    </li>)}</ol>}
    {book.error && <p className="batch-book-error">{book.error}</p>}
    {book.outputPath && <details className="batch-record-output"><summary>{t('gui.tasks.output')}</summary><code>{book.outputPath}</code></details>}
  </div>;
}

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowLeftRight, CheckCircle2, ChevronRight, CircleAlert, FileText, LoaderCircle, Square, XCircle } from 'lucide-react';
import { ApiClient } from '../api/client';
import { isBatchBookRunning, isBatchResumable, useBatchStatus, type BatchBookStatus, type BatchMetrics, type BatchStatus } from '../api/batchStatus';
import { getIntlLocale, t } from '../i18n';
import { browserPlatform } from '../platform/adapter';
import { useMetricReorder } from '../appearance/useMetricReorder';
import { useVersionMotion } from '../appearance/useVersionMotion';
import { useBatchBoardMotion } from '../appearance/useBatchBoardMotion';
import { HorizontalTransition } from './HorizontalTransition';
import { Feedback } from './Feedback';
import { fileName } from './FileImport';
import { BookExecutionRecord } from './BookExecutionRecord';
import './batchDashboard.css';

export const BATCH_METRIC_ORDER = ['progress', 'tpm', 'rpm', 'configuredConcurrency', 'successfulRequests', 'failedRequests'] as const;
export type BatchMetric = typeof BATCH_METRIC_ORDER[number];
const terminalSuccess = new Set(['completed', 'success', 'succeeded', 'polished']);
const terminalFailure = new Set(['failed', 'error', 'partial_failed', 'partial_failure', 'partial', 'interrupted']);
const metricKeys: Record<BatchMetric, string> = { progress: 'progress', tpm: 'tpm', rpm: 'rpm', configuredConcurrency: 'configured_concurrency',
  successfulRequests: 'successful_requests', failedRequests: 'failed_requests' };

export function normalizeMetricOrder(value: unknown): BatchMetric[] {
  if (!Array.isArray(value)) return [...BATCH_METRIC_ORDER];
  const valid = value.filter((item): item is BatchMetric => BATCH_METRIC_ORDER.includes(item));
  return [...new Set([...valid, ...BATCH_METRIC_ORDER])];
}

function useMetricOrder(kind: 'mother' | 'child') {
  const key = `ainiee.webui.batch.metrics.${kind}.v1`;
  const [order, setOrder] = useState<BatchMetric[]>(() => {
    try { return normalizeMetricOrder(JSON.parse(browserPlatform.preferences.getItem(key) || 'null')); }
    catch { return [...BATCH_METRIC_ORDER]; }
  });
  const [saveError, setSaveError] = useState(false);
  const move = (metric: BatchMetric, targetIndex: number) => {
    const from = order.indexOf(metric);
    if (from < 0 || targetIndex < 0 || targetIndex >= order.length || from === targetIndex) return;
    const next = [...order];
    next.splice(from, 1); next.splice(targetIndex, 0, metric);
    setOrder(next);
    try { browserPlatform.preferences.setItem(key, JSON.stringify(next)); setSaveError(false); }
    catch { setSaveError(true); }
  };
  return { order, move, saveError };
}

function Status({ status }: { status: string }) {
  const successful = terminalSuccess.has(status);
  const failed = terminalFailure.has(status);
  const stopped = ['stopped', 'cancelled'].includes(status);
  const labelStatus = successful ? 'completed' : status === 'partial_failed' || status === 'partial_failure' ? 'partial' : status;
  return <span className={`status-badge ${successful ? 'green' : failed ? 'error' : ''}`}>
    {successful ? <CheckCircle2 size={14} aria-hidden="true" /> : failed ? <CircleAlert size={14} aria-hidden="true" /> : stopped ? <XCircle size={14} aria-hidden="true" /> : <span />}
    {t(`gui.tasks.status.${labelStatus}`)}
  </span>;
}

function MetricProgress({ value, triangle = false, ready = true }: { value: number; triangle?: boolean; ready?: boolean }) {
  const percent = Math.max(0, Math.min(100, value));
  const label = ready ? `${new Intl.NumberFormat(getIntlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(percent)}%` : t('gui.tasks.status.preparing');
  return <div className={`batch-metric-progress ${triangle ? 'is-triangle' : ''}`} role="progressbar" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={ready ? Number(percent.toFixed(1)) : undefined} aria-valuetext={label} aria-label={t('gui.batch.board.progress')}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      {triangle ? <>
        <path className="batch-progress-track" d="M 60 100 L 12 17 Q 10 13 15 13 L 105 13 Q 110 13 108 17 L 63 99 Q 60 104 57 99" pathLength="100" />
        <path className="batch-progress-value" d="M 60 100 L 12 17 Q 10 13 15 13 L 105 13 Q 110 13 108 17 L 63 99 Q 60 104 57 99" pathLength="100" strokeDasharray={`${percent} 100`} />
      </> : <>
        <circle className="batch-progress-track" cx="60" cy="60" r="49" />
        <circle className="batch-progress-value" cx="60" cy="60" r="49" pathLength="100" strokeDasharray={`${percent} 100`} transform="rotate(-90 60 60)" />
      </>}
    </svg><strong>{label}</strong>
  </div>;
}

function MetricCards({ metrics, kind }: { metrics: BatchMetrics; kind: 'mother' | 'child' }) {
  const { order, move, saveError } = useMetricOrder(kind);
  const container = useRef<HTMLDivElement>(null);
  const reorder = useMetricReorder(order, move, container);
  const id = useId();
  const formatter = new Intl.NumberFormat(getIntlLocale(), { maximumFractionDigits: 0 });
  return <>
    <p id={`${id}-hint`} className="sr-only">{t('gui.batch.board.reorder_hint')}</p>
    <div ref={container} className={`batch-metrics ${kind === 'child' ? 'is-child' : ''}`} role="list" aria-label={t('gui.batch.board.metrics')}>
      {reorder.preview.map((metric, index) => {
        const label = t(`gui.batch.board.${metricKeys[metric]}`);
        const inverted = index % 2 === 1;
        return <div className={`batch-metric-card ${kind === 'child' ? 'is-triangle' : ''} ${inverted ? 'is-inverted' : ''} ${reorder.held?.target === index ? 'is-drop-target' : ''} ${reorder.held?.metric === metric ? 'is-held' : ''}`}
          role="listitem" tabIndex={0} key={index} data-batch-card="true" data-batch-slot={index} data-metric={metric}
          aria-label={t('gui.batch.board.reorder_named', { name: label })} aria-describedby={`${id}-hint`} aria-grabbed={reorder.held?.metric === metric}
          {...reorder.bindings(index)}>
          {kind === 'child' && <svg className="batch-triangle-surface" viewBox="0 0 200 184" preserveAspectRatio="none" aria-hidden="true">
            <path d={inverted ? 'M 12 3 Q 4 3 8 11 L 95 175 Q 100 184 105 175 L 192 11 Q 196 3 188 3 Z' : 'M 95 9 Q 100 0 105 9 L 192 173 Q 196 181 188 181 L 12 181 Q 4 181 8 173 Z'} />
          </svg>}
          <div className="batch-metric-content" data-metric-payload={metric}>
            <span className="batch-metric-label" id={`${id}-${metric}`}>{label}</span>
            {metric === 'progress' ? <MetricProgress value={metrics.progress} triangle={kind === 'child'} ready={metrics.workloadReady} />
              : <strong className="batch-metric-value" aria-labelledby={`${id}-${metric}`}>{!metrics.workloadReady && ['successfulRequests', 'failedRequests'].includes(metric) ? '—' : formatter.format(metrics[metric])}</strong>}
          </div>
          {reorder.menu === metric && <div className="batch-reorder-menu" role="menu" aria-label={t('gui.batch.board.reorder_named', { name: label })} onPointerDown={event => event.stopPropagation()}>
            <button type="button" role="menuitem" disabled={index === 0} onClick={() => { move(metric, index - 1); reorder.setMenu(null); }}>{t('gui.batch.board.move_before', { name: label })}</button>
            <button type="button" role="menuitem" disabled={index === order.length - 1} onClick={() => { move(metric, index + 1); reorder.setMenu(null); }}>{t('gui.batch.board.move_after', { name: label })}</button>
            <button type="button" role="menuitem" onClick={() => reorder.setMenu(null)}>{t('gui.common.close')}</button>
          </div>}
        </div>;
      })}
    </div>
    {saveError && <p className="muted batch-order-error" role="status">{t('gui.batch.board.order_not_saved')}</p>}
  </>;
}

function WorkSummary({ metrics, elapsedSeconds }: { metrics: BatchMetrics; elapsedSeconds?: number | null }) {
  const formatter = new Intl.NumberFormat(getIntlLocale(), { maximumFractionDigits: 0 });
  const elapsed = elapsedSeconds == null ? '—' : [Math.floor(elapsedSeconds / 3600), Math.floor(elapsedSeconds / 60) % 60, Math.floor(elapsedSeconds) % 60]
    .map(value => String(value).padStart(2, '0')).join(':');
  return <div className="batch-work-summary">
    <span>{metrics.workloadReady ? t('gui.batch.board.work_summary', { completed: formatter.format(metrics.completedWork), total: formatter.format(metrics.totalWork) }) : t('gui.tasks.status.preparing')}</span>
    <span>{t('gui.batch.board.token_summary', { tokens: metrics.workloadReady ? formatter.format(metrics.totalTokens) : '—' })}</span>
    {elapsedSeconds !== undefined && <span className="batch-elapsed-time">{t('gui.records.elapsed')}: {elapsed}</span>}
  </div>;
}

function BookList({ snapshot, onSelect }: { snapshot: BatchStatus; onSelect: (book: BatchBookStatus) => void }) {
  return <ul className="batch-book-list" aria-label={t('gui.batch.board.books')}>
    {snapshot.books.map((book) => {
      const running = isBatchBookRunning(book);
      return <li className="batch-book-row" key={book.childId}>
        <div className="batch-book-name"><FileText size={18} aria-hidden="true" /><span title={book.inputPath || book.name}>{fileName(book.name || book.inputPath)}</span></div>
        <div className="batch-book-state">{book.phase && <span className="muted">{t(`gui.tasks.type.${book.phase === 'translation' ? 'translate' : book.phase}`)}</span>}<Status status={book.status} /></div>
        {running ? <button type="button" className="icon-button batch-book-open" aria-label={t('gui.batch.board.open_book', { name: fileName(book.name) })}
          onClick={() => onSelect(book)}><ChevronRight size={20} aria-hidden="true" /></button>
          : terminalFailure.has(book.status) ? <CircleAlert className="batch-book-failure" size={21} aria-label={t('gui.tasks.status.failed')} /> : <span className="batch-book-placeholder" />}
        {book.error && terminalFailure.has(book.status) && <p className="batch-book-error">{book.error}</p>}
        <details className="batch-book-history"><summary>{t('gui.batch.board.book_record')}</summary>
          <BookExecutionRecord book={book} />
        </details>
      </li>;
    })}
  </ul>;
}

function DashboardContent({ snapshot, child, selectedId, setSelectedId, enter }: {
  snapshot: BatchStatus; child?: BatchBookStatus; selectedId: string | null; setSelectedId: (id: string | null) => void; enter: boolean;
}) {
  const board = useRef<HTMLDivElement>(null);
  const overviewHeading = useRef<HTMLHeadingElement>(null);
  const childBack = useRef<HTMLButtonElement>(null);
  const overviewScroll = useRef<number | undefined>(undefined);
  const selected = selectedId ? child?.childId === selectedId ? child : snapshot.books.find((book) => book.childId === selectedId) : undefined;
  const showingChild = !!selected && isBatchBookRunning(selected);
  const motion = useVersionMotion(showingChild ? 1 : 0);
  useLayoutEffect(() => {
    if (overviewScroll.current === undefined || motion.target !== Number(showingChild)) return;
    const content = board.current;
    const viewport = content?.closest<HTMLElement>('.page-slot');
    if (!content || !viewport) return;
    if (showingChild) {
      viewport.scrollTop += content.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
      childBack.current?.focus({ preventScroll: true });
    } else {
      viewport.scrollTop = overviewScroll.current;
      overviewScroll.current = undefined;
      overviewHeading.current?.focus({ preventScroll: true });
    }
  }, [motion.target, showingChild]);
  useEffect(() => {
    if (selectedId && (!selected || !isBatchBookRunning(selected))) {
      setSelectedId(null);
    }
  }, [selectedId, selected, setSelectedId]);
  useBatchBoardMotion(board, snapshot.taskId, enter);
  const runningCount = snapshot.books.filter(isBatchBookRunning).length;
  return <div ref={board} className="batch-dashboard-content">
    <HorizontalTransition motion={motion} views={[
      <div className="batch-mother-board" key="mother">
        <div className="batch-board-subheading"><h3 ref={overviewHeading} tabIndex={-1}>{t('gui.batch.board.parent')}</h3><span className="muted" role="status" aria-live="polite" aria-atomic="true">{t('gui.batch.board.books_summary', { running: runningCount, total: snapshot.books.length })}</span></div>
        <MetricCards kind="mother" metrics={snapshot.metrics} /><WorkSummary metrics={snapshot.metrics} elapsedSeconds={snapshot.elapsedSeconds} /><BookList snapshot={snapshot} onSelect={(book) => {
          overviewScroll.current = board.current?.closest<HTMLElement>('.page-slot')?.scrollTop;
          setSelectedId(book.childId);
        }} />
      </div>,
      <div className="batch-child-board" key="child">
        <div className="batch-board-subheading"><button ref={childBack} type="button" className="text-button" onClick={() => setSelectedId(null)}><ArrowLeft size={16} aria-hidden="true" />{t('gui.batch.board.back')}</button>
          <h3 title={selected?.inputPath}>{selected ? fileName(selected.name || selected.inputPath) : t('gui.batch.board.child')}</h3>{selected && <Status status={selected.status} />}</div>
        {selected && <><MetricCards kind="child" metrics={selected.metrics} /><WorkSummary metrics={selected.metrics} />
          {selected.phase && <p className="muted batch-child-phase">{t('gui.batch.board.phase', { phase: t(`gui.tasks.type.${selected.phase === 'translation' ? 'translate' : selected.phase}`) })}</p>}
          {selected.error && <Feedback message={selected.error} />}</>}
      </div>,
    ]} />
  </div>;
}

export function BatchDashboard({ api, taskId, active = true, onHide, onStop, stopping = false, canStop = false, onResume, resumeDisabled = false }: {
  api: ApiClient; taskId: string; active?: boolean; onHide?: () => void; onStop?: () => void; stopping?: boolean; canStop?: boolean;
  onResume?: () => void; resumeDisabled?: boolean;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const state = useBatchStatus(api, taskId, selectedId, active);
  useEffect(() => setSelectedId(null), [taskId]);
  const titleId = useId();
  return <section className="panel batch-dashboard" aria-labelledby={titleId} data-batch-task={taskId}>
    <header className="batch-dashboard-heading"><span className="section-icon"><ArrowLeftRight size={20} aria-hidden="true" /></span><h2 id={titleId}>{t('gui.batch.board.title')}</h2>
      {state.snapshot && <Status status={state.snapshot.status} />}
      <div className="batch-dashboard-actions">
        {onResume && state.snapshot && isBatchResumable(state.snapshot.status) && <button className="secondary-button" type="button" disabled={resumeDisabled} onClick={onResume}>{t('gui.batch.board.resume')}</button>}
        {canStop && state.snapshot?.running && onStop && <button className="secondary-button" type="button" disabled={stopping} onClick={onStop}>
          {stopping ? <LoaderCircle size={15} className="spin" aria-hidden="true" /> : <Square size={15} aria-hidden="true" />}{t('gui.tasks.stop')}
        </button>}
        {onHide && <button className="text-button" type="button" onClick={onHide}>{t('gui.batch.board.hide')}</button>}
      </div>
    </header>
    {state.error && <Feedback message={state.error} retry={state.retry} stale={!!state.snapshot} />}
    {!state.snapshot && !state.error && <p className="muted batch-dashboard-loading" role="status"><LoaderCircle size={18} className="spin" aria-hidden="true" />{t('gui.batch.board.loading')}</p>}
    {state.snapshot && <DashboardContent snapshot={state.snapshot} child={state.child} selectedId={selectedId} setSelectedId={setSelectedId} enter={active} />}
  </section>;
}

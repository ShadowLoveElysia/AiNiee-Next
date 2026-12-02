import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { TaskChartPoint, TaskStatus } from '../api/contracts';
import { getIntlLocale, t } from '../i18n';

const text = (key: string) => t(`gui.taskRun.${key}`);
const numeric = (value?: number | null, digits = 0) => value == null || !Number.isFinite(value)
  ? '—' : value.toLocaleString(getIntlLocale(), { maximumFractionDigits: digits });
const units = (value?: number) => value == null || !Number.isFinite(value)
  ? '—' : (value / 100).toLocaleString(getIntlLocale(), { style: 'percent', maximumFractionDigits: 1 });

function elapsedTime(status: TaskStatus) {
  const started = Date.parse(status.started_at || '');
  const ended = Date.parse(status.finished_at || '');
  const wall = !Number.isFinite(started) ? undefined
    : Number.isFinite(ended) ? (ended - started) / 1000 : status.running ? (Date.now() - started) / 1000 : undefined;
  const seconds = Math.max(0, Math.floor(wall ?? status.stats.elapsedTime ?? 0));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours, minutes, seconds % 60].map((value) => String(value).padStart(2, '0')).join(':');
}

export function TaskRunMonitor({ status }: { status: TaskStatus }) {
  const { stats, chart_data: chart, comparison } = status;
  const metrics = [
    ['rpm', numeric(stats.rpm, 1)], ['tpm', numeric(stats.tpm == null ? null : stats.tpm * 1000)],
    ['totalTokens', numeric(stats.totalTokens)], ['elapsed', elapsedTime(status)],
    ['success', units(stats.successRate)], ['error', units(stats.errorRate)],
  ];
  return <section className="task-run-monitor" aria-label={text('monitor')}>
    <dl className="task-run-metrics">{metrics.map(([name, value]) => <div key={name}><dt>{text(name)}</dt><dd>{value}</dd></div>)}</dl>
    {!!chart?.length && <TaskTrend chart={chart} />}
    {comparison && (comparison.source || comparison.translation) && <details className="task-run-comparison">
      <summary>{text('comparison')}<ChevronDown size={15} /></summary>
      <div className="task-run-comparison-columns">
        <section><h4>{text('source')}</h4><pre tabIndex={0}>{comparison.source}</pre></section>
        <section><h4>{text('translation')}</h4><pre tabIndex={0}>{comparison.translation}</pre></section>
      </div>
    </details>}
  </section>;
}

function TaskTrend({ chart }: { chart: TaskChartPoint[] }) {
  const [metric, setMetric] = useState<'rpm' | 'tpm' | 'totalTokens'>('rpm');
  const points = chart.flatMap((sample) => {
    const value = sample[metric];
    return value == null || !Number.isFinite(value) ? [] : [{ time: sample.time, seq: sample.seq, value: metric === 'tpm' ? value * 1000 : value }];
  });
  const max = Math.max(1, ...points.map((point) => point.value));
  return <div className="task-run-trend">
    <label>{text('trend')} <select value={metric} onChange={(event) => setMetric(event.target.value as typeof metric)}>
      <option value="rpm">{text('rpm')}</option><option value="tpm">{text('tpm')}</option><option value="totalTokens">{text('totalTokens')}</option>
    </select></label>
    {points.length ? <>
      <ol aria-hidden="true">{points.map((point) => <li key={point.seq} style={{ height: `${Math.max(3, (point.value / max) * 100)}%` }}
        title={`${point.time} · ${numeric(point.value, 1)}`} />)}</ol>
      <div className="task-run-trend-axis"><time>{points[0].time}</time><time>{points.at(-1)?.time}</time></div>
      <details><summary>{text('trend_data')}</summary>
        <table><thead><tr><th>{text('time')}</th><th>{text(metric)}</th></tr></thead>
          <tbody>{points.map((point) => <tr key={point.seq}><td>{point.time}</td><td>{numeric(point.value, 1)}</td></tr>)}</tbody></table>
      </details>
    </> : <p className="muted">{text('no_trend')}</p>}
  </div>;
}

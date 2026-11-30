import { ApiError, apiRequest } from '../api.js';
import {
  badge,
  el,
  errorBanner,
  formatBytes,
  formatDurationMs,
  formatSeconds,
  pageHeader,
  setBusy,
} from '../ui.js';

const SAMPLE_PATTERN =
  /^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(-?(?:\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|NaN|[+-]?Inf))\s*$/;
const LABEL_PATTERN = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;

interface MetricSample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

function unescapeLabel(value: string): string {
  return value.replace(/\\(.)/g, (_match: string, character: string) =>
    character === 'n' ? '\n' : character,
  );
}

export function parseMetrics(text: string): MetricSample[] {
  const samples: MetricSample[] = [];
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) {
      continue;
    }
    const match = SAMPLE_PATTERN.exec(line);
    if (match === null) {
      continue;
    }
    const name = match[1];
    const rawValue = match[3];
    if (name === undefined || rawValue === undefined) {
      continue;
    }
    const labels: Record<string, string> = {};
    const rawLabels = match[2];
    if (rawLabels !== undefined) {
      LABEL_PATTERN.lastIndex = 0;
      let labelMatch = LABEL_PATTERN.exec(rawLabels);
      while (labelMatch !== null) {
        const key = labelMatch[1];
        const value = labelMatch[2];
        if (key !== undefined && value !== undefined) {
          labels[key] = unescapeLabel(value);
        }
        labelMatch = LABEL_PATTERN.exec(rawLabels);
      }
    }
    const value = Number(rawValue);
    if (Number.isFinite(value)) {
      samples.push({ name, labels, value });
    }
  }
  return samples;
}

function sumByName(samples: MetricSample[], name: string): number {
  return samples
    .filter((sample) => sample.name === name)
    .reduce((total, sample) => total + sample.value, 0);
}

function stat(label: string, value: string, hint?: string): HTMLDivElement {
  return el(
    'div',
    { class: 'stat' },
    el('p', { class: 'stat__label', text: label }),
    el('p', { class: 'stat__value', text: value }),
    hint ? el('p', { class: 'stat__hint', text: hint }) : null,
  );
}

export async function renderMonitoring(container: HTMLElement): Promise<() => void> {
  let timer: number | null = null;
  let disposed = false;
  let refreshing = false;

  const content = el('div', { class: 'view' });
  const updated = el('p', { class: 'muted small', text: 'Not loaded yet.' });
  const refreshButton = el('button', { class: 'button button--small', type: 'button' }, 'Refresh');
  const autoRefresh = el('input', { id: 'monitoring-auto', type: 'checkbox' });

  async function load(): Promise<void> {
    if (refreshing || disposed) {
      return;
    }
    refreshing = true;
    setBusy(refreshButton, true, 'Loading…');
    try {
      const { text } = await apiRequest<string>('/metrics', { expectText: true });
      if (disposed) {
        return;
      }
      render(text);
      updated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    } catch (error: unknown) {
      if (!disposed) {
        if (error instanceof ApiError && error.status === 404) {
          content.replaceChildren(
            el(
              'div',
              { class: 'banner banner--warn' },
              'Metrics are disabled on this instance (ENABLE_METRICS=false).',
            ),
          );
        } else {
          content.replaceChildren(errorBanner(error));
        }
      }
    } finally {
      refreshing = false;
      if (!disposed) {
        setBusy(refreshButton, false);
      }
    }
  }

  function render(text: string): void {
    const samples = parseMetrics(text);
    const requests = sumByName(samples, 'opsprobe_http_requests_total');
    const errors = sumByName(samples, 'opsprobe_http_errors_total');
    const durationSum = sumByName(samples, 'opsprobe_http_request_duration_seconds_sum');
    const durationCount = sumByName(samples, 'opsprobe_http_request_duration_seconds_count');
    const averageLatencyMs = durationCount > 0 ? (durationSum / durationCount) * 1000 : 0;
    const rss = sumByName(samples, 'opsprobe_process_resident_memory_bytes');
    const heapUsed = sumByName(samples, 'opsprobe_nodejs_heap_size_used_bytes');
    const heapTotal = sumByName(samples, 'opsprobe_nodejs_heap_size_total_bytes');
    const uptime = sumByName(samples, 'opsprobe_process_uptime_seconds');
    const eventLoopLag = sumByName(samples, 'opsprobe_nodejs_eventloop_lag_seconds');
    const errorRate = requests > 0 ? (errors / requests) * 100 : 0;

    const routeTotals = new Map<string, number>();
    for (const sample of samples) {
      if (sample.name !== 'opsprobe_http_requests_total') {
        continue;
      }
      const key = `${sample.labels.method ?? 'UNKNOWN'} ${sample.labels.route ?? 'unmatched'}`;
      routeTotals.set(key, (routeTotals.get(key) ?? 0) + sample.value);
    }

    const routeRows: Array<[string, string, string]> = [...routeTotals.entries()]
      .sort((left, right) => right[1] - left[1])
      .slice(0, 12)
      .map(([key, count]) => {
        const [method, ...routeParts] = key.split(' ');
        return [method ?? 'UNKNOWN', routeParts.join(' '), String(Math.round(count))];
      });

    const statusTotals = new Map<string, number>();
    for (const sample of samples) {
      if (sample.name !== 'opsprobe_http_requests_total') {
        continue;
      }
      const statusClass = sample.labels.status_class ?? 'unknown';
      statusTotals.set(statusClass, (statusTotals.get(statusClass) ?? 0) + sample.value);
    }

    content.replaceChildren(
      el(
        'div',
        { class: 'stat-grid' },
        stat('HTTP requests', String(Math.round(requests)), `${Math.round(errors)} errors`),
        stat('Error rate', `${errorRate.toFixed(2)} %`, '4xx and 5xx responses'),
        stat(
          'Average latency',
          formatDurationMs(averageLatencyMs),
          `${Math.round(durationCount)} observations`,
        ),
        stat('Process uptime', formatSeconds(uptime), 'Since last start'),
      ),
      el(
        'div',
        { class: 'stat-grid' },
        stat(
          'Resident memory',
          formatBytes(rss),
          `Heap ${formatBytes(heapUsed)} / ${formatBytes(heapTotal)}`,
        ),
        stat('Event loop lag', `${(eventLoopLag * 1000).toFixed(2)} ms`, 'Latest sample'),
        stat(
          'Status classes',
          [...statusTotals.keys()].sort().join(', ') || '-',
          'Observed response classes',
        ),
        stat(
          'Routes tracked',
          String(routeTotals.size),
          'Route labels use registered route patterns',
        ),
      ),
      el(
        'div',
        { class: 'grid grid--two' },
        el(
          'section',
          { class: 'card' },
          el(
            'div',
            { class: 'card__header' },
            el('h3', { class: 'card__title', text: 'Requests by route' }),
            badge('Top 12', 'neutral'),
          ),
          el(
            'div',
            { class: 'card__body card__body--flush' },
            routeRows.length === 0
              ? el('p', { class: 'empty', text: 'No requests recorded yet.' })
              : el(
                  'div',
                  { class: 'table-wrap' },
                  el(
                    'table',
                    { class: 'table' },
                    el('caption', {
                      text: 'Cumulative request counts since process start.',
                    }),
                    el(
                      'thead',
                      {},
                      el(
                        'tr',
                        {},
                        el('th', { scope: 'col', text: 'Method' }),
                        el('th', { scope: 'col', text: 'Route' }),
                        el('th', { scope: 'col', text: 'Requests' }),
                      ),
                    ),
                    el(
                      'tbody',
                      {},
                      ...routeRows.map(([method, route, count]) =>
                        el(
                          'tr',
                          {},
                          el('th', { scope: 'row', text: method }),
                          el('td', { class: 'mono', text: route }),
                          el('td', { text: count }),
                        ),
                      ),
                    ),
                  ),
                ),
          ),
        ),
        el(
          'section',
          { class: 'card' },
          el(
            'div',
            { class: 'card__header' },
            el('h3', { class: 'card__title', text: 'Prometheus exposition' }),
          ),
          el(
            'div',
            { class: 'card__body' },
            el(
              'p',
              { class: 'muted small' },
              'Scrape /metrics with a Bearer token in production, or with an authenticated session.',
            ),
            el('details', {}, el('summary', { text: 'Show raw metrics' }), el('pre', { text })),
          ),
        ),
      ),
    );
  }

  refreshButton.addEventListener('click', () => {
    void load();
  });

  autoRefresh.addEventListener('change', () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    if (autoRefresh.checked) {
      timer = setInterval(() => {
        if (!document.hidden) {
          void load();
        }
      }, 10000);
    }
  });

  container.replaceChildren(
    pageHeader(
      'Monitoring',
      'Prometheus metrics exposed by this instance. Counters reset on restart.',
      [el('label', { class: 'checkbox' }, autoRefresh, 'Auto-refresh (10 s)'), refreshButton],
    ),
    updated,
    content,
  );

  await load();

  return () => {
    disposed = true;
    if (timer !== null) {
      clearInterval(timer);
    }
  };
}

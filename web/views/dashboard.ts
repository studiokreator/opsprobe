import { apiRequest } from '../api.js';
import type { HealthResponse, InfoResponse, ViewContext } from '../types.js';
import {
  badge,
  type Child,
  createKvList,
  el,
  errorBanner,
  formatDate,
  formatSeconds,
  pageHeader,
} from '../ui.js';

function stat(label: string, value: string, hint?: string): HTMLDivElement {
  return el(
    'div',
    { class: 'stat' },
    el('p', { class: 'stat__label', text: label }),
    el('p', { class: 'stat__value', text: value }),
    hint ? el('p', { class: 'stat__hint', text: hint }) : null,
  );
}

function card(title: string, body: Child, headerExtra?: Child): HTMLElement {
  return el(
    'section',
    { class: 'card' },
    el(
      'div',
      { class: 'card__header' },
      el('h3', { class: 'card__title', text: title }),
      headerExtra ?? null,
    ),
    el('div', { class: 'card__body' }, body),
  );
}

export async function renderDashboard(container: HTMLElement, ctx: ViewContext): Promise<void> {
  container.replaceChildren(
    pageHeader('Dashboard', 'A quick overview of this OpsProbe instance and its runtime.', [
      el(
        'button',
        { class: 'button button--small', type: 'button', onclick: () => ctx.reload() },
        'Refresh',
      ),
    ]),
  );

  const status = el(
    'div',
    { class: 'empty' },
    el('span', { class: 'spinner' }),
    ' Loading status…',
  );
  container.append(status);

  let health: HealthResponse;
  let info: InfoResponse;
  try {
    const [healthResult, infoResult] = await Promise.all([
      apiRequest<HealthResponse>('/health'),
      apiRequest<InfoResponse>('/api/info'),
    ]);
    health = healthResult.data;
    info = infoResult.data;
  } catch (error) {
    status.replaceWith(errorBanner(error));
    return;
  }

  status.remove();
  ctx.onInfo?.(info);

  const healthy = health.status === 'ok';
  container.append(
    el(
      'div',
      { class: 'stat-grid' },
      stat(
        'Status',
        healthy ? 'Operational' : 'Degraded',
        `Readiness: ${health.checks.readiness ?? 'unknown'}`,
      ),
      stat('Uptime', formatSeconds(health.uptimeSeconds), `Started ${formatDate(info.startedAt)}`),
      stat('Version', health.version, `Build ${health.buildId}`),
      stat('Environment', health.environment, `Instance ${info.instanceId}`),
    ),
  );

  const checkRows = Object.entries(health.checks).map(([name, value]) => {
    const ok = value === 'ok' || value === 'ready';
    return [name, badge(value, ok ? 'ok' : 'warn')] as [string, HTMLElement];
  });

  const authLabel = health.authMode === 'password' ? 'Shared password' : 'Disabled (development)';

  container.append(
    el(
      'div',
      { class: 'grid grid--two' },
      card(
        'Health checks',
        [
          el(
            'div',
            { class: 'table-wrap' },
            el(
              'table',
              { class: 'table' },
              el(
                'thead',
                {},
                el(
                  'tr',
                  {},
                  el('th', { scope: 'col', text: 'Check' }),
                  el('th', { scope: 'col', text: 'Result' }),
                ),
              ),
              el(
                'tbody',
                {},
                ...checkRows.map(([name, value]) =>
                  el('tr', {}, el('th', { scope: 'row', text: name }), el('td', {}, value)),
                ),
              ),
            ),
          ),
          el(
            'p',
            { class: 'muted small' },
            'Detailed readiness is authenticated. Public probes are limited to /health/live and /health/ready.',
          ),
        ],
        badge(healthy ? 'Healthy' : 'Attention', healthy ? 'ok' : 'warn'),
      ),
      card(
        'Build & runtime',
        createKvList([
          ['Application', `${info.name} ${info.version}`],
          ['Environment', info.environment],
          ['Build ID', info.build.id],
          ['Git commit', info.build.commit],
          ['Built at', formatDate(info.build.timestamp)],
          ['Instance ID', info.instanceId],
          ['Process uptime', formatSeconds(info.uptimeSeconds)],
        ]),
      ),
      card(
        'Security posture',
        createKvList([
          ['Authentication', authLabel],
          ['Metrics endpoint', health.metricsEnabled ? 'Enabled' : 'Disabled'],
          ['Session storage', 'In-memory, instance-local'],
          ['Outbound probing', 'Not available by design'],
          ['Persistent storage', 'None'],
        ]),
      ),
      card(
        'Capabilities',
        el(
          'ul',
          { class: 'capabilities' },
          el('li', {}, 'Inbound HTTP request echo and header inspection'),
          el('li', {}, 'Delay and status-code simulation for reverse-proxy tests'),
          el('li', {}, 'Runtime, memory, CPU and container diagnostics'),
          el('li', {}, 'Prometheus metrics with token or session authentication'),
          el('li', {}, 'Strict security headers and rate limiting'),
        ),
      ),
    ),
  );
}

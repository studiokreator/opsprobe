import { apiRequest } from '../api.js';
import type { HealthResponse, InfoResponse, VersionResponse, ViewContext } from '../types.js';
import {
  badge,
  createKvList,
  el,
  errorBanner,
  formatDate,
  formatSeconds,
  pageHeader,
} from '../ui.js';

function card(title: string, body: Node, extra?: Node): HTMLElement {
  return el(
    'section',
    { class: 'card' },
    el(
      'div',
      { class: 'card__header' },
      el('h3', { class: 'card__title', text: title }),
      extra ?? null,
    ),
    el('div', { class: 'card__body' }, body),
  );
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

export async function renderInfo(container: HTMLElement, ctx: ViewContext): Promise<void> {
  container.replaceChildren(
    pageHeader('Application info', 'Build metadata, runtime details and security posture.'),
  );

  const placeholder = el('div', { class: 'empty' }, el('span', { class: 'spinner' }), ' Loading…');
  container.append(placeholder);

  let info: InfoResponse;
  let version: VersionResponse;
  let health: HealthResponse;
  try {
    const [infoResult, versionResult, healthResult] = await Promise.all([
      apiRequest<InfoResponse>('/api/info'),
      apiRequest<VersionResponse>('/api/version'),
      apiRequest<HealthResponse>('/health'),
    ]);
    info = infoResult.data;
    version = versionResult.data;
    health = healthResult.data;
  } catch (error) {
    placeholder.replaceWith(errorBanner(error));
    return;
  }

  placeholder.remove();
  ctx.onInfo?.(info);

  container.append(
    el(
      'div',
      { class: 'stat-grid' },
      stat('Application', `${info.name} ${info.version}`, 'Self-hosted diagnostics'),
      stat('Environment', info.environment, `Instance ${info.instanceId}`),
      stat('Build', version.buildId, `Commit ${version.gitCommit}`),
      stat('Uptime', formatSeconds(info.uptimeSeconds), `Started ${formatDate(info.startedAt)}`),
    ),
    el(
      'div',
      { class: 'grid grid--two' },
      card(
        'Build metadata',
        createKvList([
          ['Name', info.name],
          ['Version', info.version],
          ['Build ID', version.buildId],
          ['Git commit', version.gitCommit],
          ['Built at', formatDate(version.buildTimestamp)],
          ['Environment', info.environment],
        ]),
        badge('MIT licensed', 'neutral'),
      ),
      card(
        'Runtime',
        createKvList([
          ['Instance ID', info.instanceId],
          ['Started at', formatDate(info.startedAt)],
          ['Process uptime', formatSeconds(info.uptimeSeconds)],
          ['Health status', health.status],
          ['Readiness', health.checks.readiness ?? 'unknown'],
        ]),
      ),
      card(
        'Security posture',
        createKvList([
          [
            'Authentication',
            health.authMode === 'password' ? 'Shared password' : 'Disabled (development)',
          ],
          ['Metrics', health.metricsEnabled ? 'Enabled' : 'Disabled'],
          ['Session storage', 'In-memory, ephemeral'],
          ['Persistent data', 'None'],
          ['Outbound requests', 'Not supported'],
          ['OS commands', 'Not supported'],
        ]),
      ),
      card(
        'Endpoints',
        el(
          'div',
          { class: 'stack' },
          createKvList([
            ['GET /health/live', badge('Public', 'info')],
            ['GET /health/ready', badge('Public', 'info')],
            ['GET /health', badge('Authenticated', 'ok')],
            ['GET /metrics', badge('Token or session', 'warn')],
            ['GET /api/diagnostics', badge('Authenticated', 'ok')],
          ]),
          el(
            'p',
            { class: 'muted small' },
            'All API routes other than the liveness and readiness probes require authentication.',
          ),
        ),
      ),
    ),
  );
}

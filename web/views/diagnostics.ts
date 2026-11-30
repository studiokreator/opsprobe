import { apiRequest } from '../api.js';
import type { DiagnosticsResponse } from '../types.js';
import {
  badge,
  createKvList,
  el,
  errorBanner,
  formatBytes,
  formatDate,
  formatSeconds,
  pageHeader,
  setBusy,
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

function memoryBar(label: string, used: number, total: number): HTMLElement {
  const ratio = total > 0 ? Math.min(100, (used / total) * 100) : 0;
  return el(
    'div',
    { class: 'stack stack--tight' },
    el(
      'div',
      { class: 'row' },
      el('span', { class: 'muted small', text: label }),
      el('span', { class: 'small', text: `${formatBytes(used)} / ${formatBytes(total)}` }),
    ),
    el('progress', { class: 'progress', value: ratio, max: 100, 'aria-label': `${label} usage` }),
  );
}

export async function renderDiagnostics(container: HTMLElement): Promise<() => void> {
  let timer: number | null = null;
  let disposed = false;
  let refreshing = false;

  const content = el('div', { class: 'view' });
  const updated = el('p', { class: 'muted small', text: 'Not loaded yet.' });
  const refreshButton = el('button', { class: 'button button--small', type: 'button' }, 'Refresh');
  const autoRefresh = el('input', { id: 'diagnostics-auto', type: 'checkbox' });

  async function load(): Promise<void> {
    if (refreshing || disposed) {
      return;
    }
    refreshing = true;
    setBusy(refreshButton, true, 'Loading…');
    try {
      const { data } = await apiRequest<DiagnosticsResponse>('/api/diagnostics');
      if (disposed) {
        return;
      }
      render(data);
      updated.textContent = `Updated ${new Date().toLocaleTimeString()}`;
    } catch (error: unknown) {
      if (!disposed) {
        content.replaceChildren(errorBanner(error));
      }
    } finally {
      refreshing = false;
      if (!disposed) {
        setBusy(refreshButton, false);
      }
    }
  }

  function render(data: DiagnosticsResponse): void {
    content.replaceChildren(
      el(
        'div',
        { class: 'stat-grid' },
        el(
          'div',
          { class: 'stat' },
          el('p', { class: 'stat__label', text: 'Node.js' }),
          el('p', { class: 'stat__value', text: data.runtime.nodeVersion }),
          el('p', {
            class: 'stat__hint',
            text: `${data.runtime.platform} / ${data.runtime.arch}`,
          }),
        ),
        el(
          'div',
          { class: 'stat' },
          el('p', { class: 'stat__label', text: 'Process uptime' }),
          el('p', { class: 'stat__value', text: formatSeconds(data.runtime.uptimeSeconds) }),
          el('p', { class: 'stat__hint', text: `Started ${formatDate(data.runtime.startedAt)}` }),
        ),
        el(
          'div',
          { class: 'stat' },
          el('p', { class: 'stat__label', text: 'Resident memory' }),
          el('p', { class: 'stat__value', text: formatBytes(data.memory.rssBytes) }),
          el('p', {
            class: 'stat__hint',
            text: `Heap ${formatBytes(data.memory.heapUsedBytes)}`,
          }),
        ),
        el(
          'div',
          { class: 'stat' },
          el('p', { class: 'stat__label', text: 'CPU cores' }),
          el('p', { class: 'stat__value', text: String(data.cpu.count) }),
          el('p', { class: 'stat__hint', text: data.cpu.model }),
        ),
      ),
      el(
        'div',
        { class: 'grid grid--two' },
        card(
          'Runtime',
          createKvList([
            ['Node.js', data.runtime.nodeVersion],
            ['Platform', `${data.runtime.platform} (${data.runtime.arch})`],
            ['Kernel', data.runtime.release],
            ['PID', String(data.runtime.pid)],
            ['Hostname', data.runtime.hostname],
            ['Instance ID', data.runtime.instanceId],
            ['Started at', formatDate(data.runtime.startedAt)],
          ]),
        ),
        card(
          'Memory',
          el(
            'div',
            { class: 'stack' },
            memoryBar('Heap', data.memory.heapUsedBytes, data.memory.heapTotalBytes),
            createKvList([
              ['RSS', formatBytes(data.memory.rssBytes)],
              ['Heap total', formatBytes(data.memory.heapTotalBytes)],
              ['Heap used', formatBytes(data.memory.heapUsedBytes)],
              ['External', formatBytes(data.memory.externalBytes)],
              ['Array buffers', formatBytes(data.memory.arrayBuffersBytes)],
            ]),
          ),
        ),
        card(
          'CPU',
          createKvList([
            ['Model', data.cpu.model],
            ['Cores', String(data.cpu.count)],
            ['Speed', `${data.cpu.speedMHz} MHz`],
            ['User time', formatSeconds(data.cpu.processUserMicros / 1_000_000)],
            ['System time', formatSeconds(data.cpu.processSystemMicros / 1_000_000)],
          ]),
        ),
        card(
          'Container & proxy',
          createKvList([
            [
              'Containerized',
              data.container.containerized
                ? badge(data.container.runtime ?? 'unknown', 'info')
                : badge('No', 'neutral'),
            ],
            ['Trust proxy', data.proxy.trustProxy ? 'Enabled' : 'Disabled'],
            ['Client IP', data.proxy.ip],
            ['Protocol', data.proxy.protocol],
            ['Host header', data.proxy.host],
            [
              'Forwarded chain',
              data.proxy.forwardedIps.length > 0 ? data.proxy.forwardedIps.join(', ') : '-',
            ],
          ]),
        ),
        card(
          'Build',
          createKvList([
            ['Environment', data.environment],
            ['Build ID', data.build.id],
            ['Git commit', data.build.commit],
            ['Built at', formatDate(data.build.timestamp)],
          ]),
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
      }, 5000);
    }
  });

  container.replaceChildren(
    pageHeader(
      'Diagnostics',
      'Runtime, memory, CPU and container details reported by the server process.',
      [el('label', { class: 'checkbox' }, autoRefresh, 'Auto-refresh (5 s)'), refreshButton],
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

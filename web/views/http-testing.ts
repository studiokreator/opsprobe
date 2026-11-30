import { getCsrfToken } from '../api.js';
import {
  badge,
  el,
  errorBanner,
  formatBytes,
  formatDurationMs,
  pageHeader,
  setBusy,
  statusVariant,
} from '../ui.js';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];

interface TestResult {
  response: Response;
  text: string;
  durationMs: number;
  bytes: number;
}

function parseRelativePath(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '' || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return null;
  }
  if (/[\s\\]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

function prettyBody(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

async function sendTestRequest(
  path: string,
  method: string,
  bodyText: string,
): Promise<TestResult> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: string | null = null;
  if (bodyText !== '') {
    headers['Content-Type'] = 'application/json';
    body = bodyText;
  }
  const csrf = getCsrfToken();
  if (csrf !== null && method !== 'GET' && method !== 'HEAD') {
    headers['X-CSRF-Token'] = csrf;
  }

  const started = performance.now();
  const response = await fetch(path, {
    method,
    headers,
    body,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const text = await response.text();
  const durationMs = performance.now() - started;
  return { response, text, durationMs, bytes: byteLength(text) };
}

function renderResult(target: HTMLElement, result: TestResult, requestLabel: string): void {
  const { response, text, durationMs, bytes } = result;
  const headers = [...response.headers.entries()].sort(([left], [right]) =>
    left.localeCompare(right),
  );

  const headerTable = el('div', { class: 'table-wrap' });
  if (headers.length === 0) {
    headerTable.append(el('p', { class: 'empty', text: 'No response headers were exposed.' }));
  } else {
    headerTable.append(
      el(
        'table',
        { class: 'table' },
        el('caption', { text: 'Response headers' }),
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', { scope: 'col', text: 'Name' }),
            el('th', { scope: 'col', text: 'Value' }),
          ),
        ),
        el(
          'tbody',
          {},
          ...headers.map(([name, value]) =>
            el(
              'tr',
              {},
              el('th', { scope: 'row', class: 'mono', text: name }),
              el('td', { class: 'mono', text: value }),
            ),
          ),
        ),
      ),
    );
  }

  const redirected =
    response.redirected === true
      ? el('p', { class: 'result__summary', text: `Followed redirect to ${response.url}` })
      : null;

  target.replaceChildren(
    el(
      'div',
      { class: 'result' },
      el(
        'div',
        { class: 'result__meta' },
        badge(
          `${response.status} ${response.statusText || ''}`.trim(),
          statusVariant(response.status),
        ),
        el('span', {
          class: 'result__summary',
          text: `${requestLabel} · ${formatDurationMs(durationMs)} · ${formatBytes(bytes)}`,
        }),
      ),
      redirected,
      headerTable,
      el(
        'div',
        { class: 'stack' },
        el('p', { class: 'card__title', text: 'Response body' }),
        el('pre', { text: prettyBody(text) }),
      ),
    ),
  );
}

function renderResultError(target: HTMLElement, error: unknown): void {
  target.replaceChildren(errorBanner(error));
}

export async function renderHttpTesting(container: HTMLElement): Promise<void> {
  container.replaceChildren(
    pageHeader(
      'HTTP testing',
      'Send requests to this OpsProbe instance and inspect exactly what it receives and returns.',
    ),
  );

  const resultPanel = el('div', { class: 'empty', text: 'Send a request to see the response.' });

  const methodSelect = el(
    'select',
    { id: 'request-method', name: 'method' },
    ...METHODS.map((method) => el('option', { value: method, text: method })),
  );
  const pathInput = el('input', {
    id: 'request-path',
    name: 'path',
    type: 'text',
    value: '/api/echo',
    spellcheck: false,
    autocomplete: 'off',
  });
  const bodyInput = el('textarea', {
    id: 'request-body',
    name: 'body',
    placeholder: '{"message":"hello"}',
    spellcheck: false,
  });
  const bodyField = el(
    'div',
    { class: 'field' },
    el('label', { for: 'request-body', text: 'JSON body (optional)' }),
    bodyInput,
  );
  bodyField.hidden = true;

  methodSelect.addEventListener('change', () => {
    bodyField.hidden = methodSelect.value === 'GET' || methodSelect.value === 'HEAD';
  });

  const sendButton = el(
    'button',
    { class: 'button button--primary', type: 'submit' },
    'Send request',
  );
  const builderForm = el(
    'form',
    { class: 'form', novalidate: true },
    el(
      'div',
      { class: 'form-row' },
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'request-method', text: 'Method' }),
        methodSelect,
      ),
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'request-path', text: 'Path' }),
        pathInput,
        el('p', {
          class: 'field__hint',
          text: 'Relative same-origin path, for example /api/echo?foo=bar',
        }),
      ),
    ),
    bodyField,
    el('div', { class: 'inline-actions' }, sendButton),
  );

  builderForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const path = parseRelativePath(pathInput.value);
    if (path === null) {
      renderResultError(
        resultPanel,
        new Error('Enter a relative path that starts with a single forward slash.'),
      );
      pathInput.focus();
      return;
    }
    const bodyText = bodyField.hidden ? '' : bodyInput.value.trim();
    if (bodyText !== '') {
      try {
        JSON.parse(bodyText);
      } catch {
        renderResultError(resultPanel, new Error('The request body must be valid JSON.'));
        return;
      }
    }
    setBusy(sendButton, true, 'Sending…');
    void sendTestRequest(path, methodSelect.value, bodyText)
      .then((result) => renderResult(resultPanel, result, `${methodSelect.value} ${path}`))
      .catch((error: unknown) => renderResultError(resultPanel, error))
      .finally(() => setBusy(sendButton, false));
  });

  const presets: Array<[string, string, string]> = [
    ['Echo', 'GET', '/api/echo'],
    ['Headers', 'GET', '/api/headers'],
    ['JSON echo', 'POST', '/api/echo'],
    ['Delay', 'GET', '/api/delay?ms=250'],
    ['Server error', 'GET', '/api/status/503'],
  ];

  const presetBar = el(
    'div',
    { class: 'toolbar' },
    el('span', { class: 'muted small', text: 'Presets:' }),
    ...presets.map(([label, method, path]) =>
      el(
        'button',
        {
          class: 'button button--small',
          type: 'button',
          onclick: () => {
            methodSelect.value = method;
            bodyField.hidden = method === 'GET' || method === 'HEAD';
            pathInput.value = path;
            pathInput.focus();
          },
        },
        label,
      ),
    ),
  );

  const delayInput = el('input', {
    id: 'delay-ms',
    name: 'ms',
    type: 'number',
    min: '0',
    max: '10000',
    step: '1',
    value: '250',
  });
  const delayButton = el('button', { class: 'button', type: 'submit' }, 'Run delay');
  const delayForm = el(
    'form',
    { class: 'form', novalidate: true },
    el(
      'div',
      { class: 'form-row' },
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'delay-ms', text: 'Delay in milliseconds' }),
        delayInput,
      ),
    ),
    el('div', { class: 'inline-actions' }, delayButton),
  );

  delayForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const ms = Number(delayInput.value);
    if (!Number.isInteger(ms) || ms < 0) {
      renderResultError(resultPanel, new Error('Delay must be a non-negative integer.'));
      return;
    }
    setBusy(delayButton, true, 'Waiting…');
    const path = `/api/delay?ms=${encodeURIComponent(String(ms))}`;
    void sendTestRequest(path, 'GET', '')
      .then((result) => renderResult(resultPanel, result, `GET ${path}`))
      .catch((error: unknown) => renderResultError(resultPanel, error))
      .finally(() => setBusy(delayButton, false));
  });

  const statusSelect = el(
    'select',
    { id: 'status-code', name: 'code' },
    ...[200, 201, 301, 302, 400, 401, 403, 404, 429, 500, 502, 503].map((code) =>
      el('option', { value: String(code), text: String(code) }),
    ),
  );
  const locationInput = el('input', {
    id: 'status-location',
    name: 'location',
    type: 'text',
    value: '/api/echo',
    spellcheck: false,
  });
  const contentTypeSelect = el(
    'select',
    { id: 'status-content-type', name: 'contentType' },
    el('option', { value: '', text: 'Default (application/json)' }),
    el('option', { value: 'application/json', text: 'application/json' }),
    el('option', { value: 'text/plain', text: 'text/plain' }),
  );
  const statusButton = el('button', { class: 'button', type: 'submit' }, 'Simulate status');
  const statusForm = el(
    'form',
    { class: 'form', novalidate: true },
    el(
      'div',
      { class: 'form-row' },
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'status-code', text: 'Status code' }),
        statusSelect,
      ),
      el(
        'div',
        { class: 'field' },
        el('label', { for: 'status-content-type', text: 'Content type' }),
        contentTypeSelect,
      ),
    ),
    el(
      'div',
      { class: 'field' },
      el('label', { for: 'status-location', text: 'Redirect location (301/302 only)' }),
      locationInput,
      el('p', {
        class: 'field__hint',
        text: 'Relative same-origin paths only. Browsers follow redirects automatically.',
      }),
    ),
    el('div', { class: 'inline-actions' }, statusButton),
  );

  statusForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const params = new URLSearchParams();
    const location = locationInput.value.trim();
    const contentType = contentTypeSelect.value;
    if (location !== '') {
      params.set('location', location);
    }
    if (contentType !== '') {
      params.set('contentType', contentType);
    }
    const query = params.toString();
    const path = `/api/status/${statusSelect.value}${query === '' ? '' : `?${query}`}`;
    setBusy(statusButton, true, 'Sending…');
    void sendTestRequest(path, 'GET', '')
      .then((result) => renderResult(resultPanel, result, `GET ${path}`))
      .catch((error: unknown) => renderResultError(resultPanel, error))
      .finally(() => setBusy(statusButton, false));
  });

  container.append(
    el(
      'div',
      { class: 'banner' },
      'Requests are always sent to this instance. Absolute URLs, outbound probing and arbitrary header injection are not supported.',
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
          el('h3', { class: 'card__title', text: 'Request builder' }),
        ),
        el('div', { class: 'card__body' }, presetBar, builderForm),
      ),
      el(
        'section',
        { class: 'card' },
        el('div', { class: 'card__header' }, el('h3', { class: 'card__title', text: 'Response' })),
        el('div', { class: 'card__body' }, resultPanel),
      ),
      el(
        'section',
        { class: 'card' },
        el(
          'div',
          { class: 'card__header' },
          el('h3', { class: 'card__title', text: 'Delay simulator' }),
        ),
        el(
          'div',
          { class: 'card__body' },
          el(
            'p',
            { class: 'muted small' },
            'Hold a request open to test timeouts and retries in your reverse proxy.',
          ),
          delayForm,
        ),
      ),
      el(
        'section',
        { class: 'card' },
        el(
          'div',
          { class: 'card__header' },
          el('h3', { class: 'card__title', text: 'Status simulator' }),
        ),
        el(
          'div',
          { class: 'card__body' },
          el(
            'p',
            { class: 'muted small' },
            'Return a controlled status code with optional safe headers.',
          ),
          statusForm,
        ),
      ),
    ),
  );
}

import type { BadgeVariant, StatusVariant } from './types.js';

export interface ElementProps {
  class?: string;
  text?: string | number;
  dataset?: Record<string, string | number | boolean>;
  onclick?: (event: MouseEvent) => void;
  onsubmit?: (event: SubmitEvent) => void;
  onchange?: (event: Event) => void;
  oninput?: (event: Event) => void;
  [key: string]: unknown;
}

export type Child = Node | string | number | boolean | null | undefined | Child[];
type FlatChild = Node | string | number | boolean | null | undefined;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) {
      continue;
    }
    if (key === 'class' && typeof value === 'string') {
      node.className = value;
    } else if (key === 'text') {
      node.textContent = String(value);
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dataKey, dataValue] of Object.entries(
        value as Record<string, string | number | boolean>,
      )) {
        node.dataset[dataKey] = String(dataValue);
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key in node) {
      (node as unknown as Record<string, unknown>)[key] = value;
    } else {
      node.setAttribute(key, String(value));
    }
  }

  for (const child of children.flat() as FlatChild[]) {
    if (child === undefined || child === null || child === false) {
      continue;
    }
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }

  return node;
}

export function clear(node: Element): void {
  node.replaceChildren();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    return '-';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  const units = ['KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit] ?? 'TiB'}`;
}

export function formatDurationMs(milliseconds: number): string {
  if (!Number.isFinite(milliseconds)) {
    return '-';
  }
  if (milliseconds < 1000) {
    return `${Math.round(milliseconds)} ms`;
  }
  if (milliseconds < 60_000) {
    return `${(milliseconds / 1000).toFixed(2)} s`;
  }
  const minutes = Math.floor(milliseconds / 60_000);
  const seconds = Math.round((milliseconds % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function formatSeconds(seconds: number): string {
  return formatDurationMs(seconds * 1000);
}

export function formatDate(value: string | null | undefined): string {
  if (typeof value !== 'string' || value === '' || value === 'unknown') {
    return value === 'unknown' ? 'unknown' : '-';
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function statusVariant(statusCode: number): StatusVariant {
  if (statusCode >= 200 && statusCode < 300) {
    return 'ok';
  }
  if (statusCode >= 300 && statusCode < 400) {
    return 'info';
  }
  if (statusCode >= 400 && statusCode < 500) {
    return 'warn';
  }
  return 'err';
}

export function toast(message: string, variant: 'info' | BadgeVariant = 'info'): void {
  const region = document.getElementById('toast-region');
  if (region === null) {
    return;
  }
  const node = el('div', { class: `toast toast--${variant}`, role: 'status' }, message);
  region.append(node);
  setTimeout(() => {
    node.remove();
  }, 4500);
}

export function setBusy(
  button: HTMLButtonElement | null,
  busy: boolean,
  busyLabel = 'Working…',
): void {
  if (button === null) {
    return;
  }
  if (busy) {
    button.dataset.label = button.textContent ?? '';
    button.textContent = busyLabel;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  } else {
    button.textContent = button.dataset.label ?? button.textContent;
    delete button.dataset.label;
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

export function createKvList(
  entries: ReadonlyArray<readonly [string, Node | string | number]>,
): HTMLDListElement {
  const list = el('dl', { class: 'kv' });
  for (const [label, value] of entries) {
    list.append(el('dt', { text: label }), el('dd', {}, value));
  }
  return list;
}

export function createTable(
  caption: string,
  headers: string[],
  rows: Array<Array<Node | string | number>>,
): HTMLDivElement {
  const table = el(
    'table',
    { class: 'table' },
    el('caption', { text: caption }),
    el(
      'thead',
      {},
      el('tr', {}, ...headers.map((header) => el('th', { scope: 'col', text: header }))),
    ),
    el(
      'tbody',
      {},
      ...rows.map((row) =>
        el(
          'tr',
          {},
          ...row.map((cell, index) =>
            index === 0 ? el('th', { scope: 'row' }, cell) : el('td', {}, cell),
          ),
        ),
      ),
    ),
  );
  return el('div', { class: 'table-wrap' }, table);
}

export function pageHeader(
  title: string,
  description: string | undefined,
  actions: Node[] = [],
): HTMLDivElement {
  return el(
    'div',
    { class: 'page-header' },
    el('div', {}, el('h2', { text: title }), description ? el('p', { text: description }) : null),
    actions.length > 0 ? el('div', { class: 'inline-actions' }, ...actions) : null,
  );
}

export function errorBanner(error: unknown): HTMLDivElement {
  const message = error instanceof Error ? error.message : 'An unexpected error occurred.';
  return el('div', { class: 'banner banner--err', role: 'alert' }, message);
}

export function badge(text: string, variant: BadgeVariant = 'neutral'): HTMLSpanElement {
  return el('span', { class: `badge badge--${variant}`, text });
}

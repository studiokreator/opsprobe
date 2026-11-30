import {
  ApiError,
  apiRequest,
  clearSession,
  getSession,
  loadSession,
  login,
  logout,
} from './api.js';
import type { HealthResponse, SessionState, ViewContext } from './types.js';
import { errorBanner, toast } from './ui.js';
import { renderDashboard } from './views/dashboard.js';
import { renderDiagnostics } from './views/diagnostics.js';
import { renderHttpTesting } from './views/http-testing.js';
import { renderInfo } from './views/info.js';
import { renderMonitoring } from './views/monitoring.js';

type RouteName = 'dashboard' | 'http' | 'diagnostics' | 'monitoring' | 'info';

interface RouteDefinition {
  title: string;
  render: (container: HTMLElement, ctx: ViewContext) => Promise<unknown>;
}

const ROUTES: Record<RouteName, RouteDefinition> = {
  dashboard: { title: 'Dashboard', render: renderDashboard },
  http: { title: 'HTTP testing', render: renderHttpTesting },
  diagnostics: { title: 'Diagnostics', render: renderDiagnostics },
  monitoring: { title: 'Monitoring', render: renderMonitoring },
  info: { title: 'Application info', render: renderInfo },
};

const THEME_KEY = 'opsprobe-theme';

function byId<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) {
    throw new Error(`Missing required element #${id}`);
  }
  return node as T;
}

const dom = {
  boot: byId<HTMLElement>('boot'),
  loginView: byId<HTMLElement>('login-view'),
  shell: byId<HTMLElement>('app-shell'),
  navToggle: byId<HTMLButtonElement>('nav-toggle'),
  sidebar: byId<HTMLElement>('app-sidebar'),
  navBackdrop: byId<HTMLElement>('nav-backdrop'),
  loginForm: byId<HTMLFormElement>('login-form'),
  loginError: byId<HTMLParagraphElement>('login-error'),
  loginSubmit: byId<HTMLButtonElement>('login-submit'),
  password: byId<HTMLInputElement>('password'),
  logout: byId<HTMLButtonElement>('logout-button'),
  authBadge: byId<HTMLSpanElement>('auth-badge'),
  themeToggle: byId<HTMLButtonElement>('theme-toggle'),
  themeIcon: byId<HTMLSpanElement>('theme-icon'),
  pageTitle: byId<HTMLHeadingElement>('page-title'),
  view: byId<HTMLDivElement>('view'),
  sidebarVersion: byId<HTMLSpanElement>('sidebar-version'),
  footerVersion: byId<HTMLSpanElement>('footer-version'),
  main: byId<HTMLElement>('main-content'),
};

let session: SessionState | null = null;
let currentCleanup: (() => void) | null = null;
let renderSequence = 0;

function parseRoute(): RouteName | 'login' {
  const hash = window.location.hash.replace(/^#\/?/, '');
  const name = hash.split('?')[0] ?? '';
  if (name === '' || name === 'login') {
    return name === 'login' ? 'login' : 'dashboard';
  }
  if (Object.hasOwn(ROUTES, name)) {
    return name as RouteName;
  }
  return 'dashboard';
}

function setTheme(theme: 'light' | 'dark', persist: boolean): void {
  document.documentElement.dataset.theme = theme;
  dom.themeIcon.textContent = theme === 'dark' ? '☀' : '☾';
  dom.themeToggle.setAttribute(
    'aria-label',
    theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme',
  );
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // Storage can be unavailable in hardened browser profiles.
    }
  }
}

function initialTheme(): 'light' | 'dark' {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Fall back to the system preference.
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function isNavOpen(): boolean {
  return dom.shell.dataset.navOpen === 'true';
}

function setNavOpen(open: boolean, returnFocus = false): void {
  if (open) {
    dom.shell.dataset.navOpen = 'true';
    dom.navToggle.setAttribute('aria-expanded', 'true');
    dom.navToggle.setAttribute('aria-label', 'Close navigation menu');
    document.body.classList.add('nav-open');
    dom.sidebar.querySelector<HTMLAnchorElement>('.nav__link')?.focus();
    return;
  }

  delete dom.shell.dataset.navOpen;
  dom.navToggle.setAttribute('aria-expanded', 'false');
  dom.navToggle.setAttribute('aria-label', 'Open navigation menu');
  document.body.classList.remove('nav-open');
  if (returnFocus) {
    dom.navToggle.focus();
  }
}

function updateChrome(info: { version?: string }): void {
  const version = typeof info.version === 'string' ? info.version : '-';
  dom.sidebarVersion.textContent = version;
  dom.footerVersion.textContent = version;
}

function showLogin(message?: string): void {
  session = null;
  setNavOpen(false);
  if (currentCleanup !== null) {
    currentCleanup();
    currentCleanup = null;
  }
  dom.shell.hidden = true;
  dom.loginView.hidden = false;
  dom.loginError.hidden = message === undefined;
  dom.loginError.textContent = message ?? '';
  if (window.location.hash !== '#/login') {
    window.location.hash = '#/login';
  }
  dom.password.focus();
}

function showApp(): void {
  dom.loginView.hidden = true;
  dom.shell.hidden = false;
  dom.authBadge.hidden = false;
  if (session !== null && session.authMode === 'disabled') {
    dom.authBadge.textContent = 'Authentication disabled';
    dom.authBadge.className = 'badge badge--warn';
    dom.logout.hidden = true;
  } else {
    dom.authBadge.textContent = 'Authenticated';
    dom.authBadge.className = 'badge badge--ok';
    dom.logout.hidden = false;
  }
}

function handleSessionExpired(): void {
  clearSession();
  showLogin('Your session has expired. Sign in again.');
}

async function renderRoute(): Promise<void> {
  if (session === null) {
    return;
  }
  const route = parseRoute();
  if (route === 'login') {
    window.location.hash = '#/dashboard';
    return;
  }

  const definition = ROUTES[route];
  dom.pageTitle.textContent = definition.title;
  document.title = `${definition.title} · OpsProbe`;
  for (const link of document.querySelectorAll<HTMLAnchorElement>('.nav__link')) {
    if (link.dataset.route === route) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  }

  if (currentCleanup !== null) {
    currentCleanup();
    currentCleanup = null;
  }

  const sequence = ++renderSequence;
  const container = dom.view;
  container.replaceChildren();

  const ctx: ViewContext = {
    navigate: (target) => {
      window.location.hash = `#/${target}`;
    },
    reload: () => {
      void renderRoute();
    },
    onInfo: updateChrome,
  };

  try {
    const cleanup = await definition.render(container, ctx);
    const cleanupFn = typeof cleanup === 'function' ? (cleanup as () => void) : null;
    if (sequence !== renderSequence) {
      cleanupFn?.();
      return;
    }
    currentCleanup = cleanupFn;
  } catch (error: unknown) {
    if (sequence !== renderSequence) {
      return;
    }
    if (error instanceof ApiError && error.status === 401) {
      handleSessionExpired();
      return;
    }
    container.replaceChildren(errorBanner(error));
  }
}

async function enterApp(): Promise<void> {
  session = getSession();
  showApp();
  if (window.location.hash === '' || window.location.hash === '#/login') {
    history.replaceState(null, '', '#/dashboard');
  }
  try {
    const { data } = await apiRequest<HealthResponse>('/health');
    updateChrome(data);
  } catch {
    // Chrome metadata is cosmetic; the views surface their own errors.
  }
  await renderRoute();
}

async function handleLogin(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  const password = dom.password.value;
  if (password === '') {
    dom.loginError.hidden = false;
    dom.loginError.textContent = 'Enter the shared password.';
    dom.password.focus();
    return;
  }

  dom.loginSubmit.disabled = true;
  dom.loginSubmit.textContent = 'Signing in…';
  dom.loginError.hidden = true;
  try {
    await login(password);
    dom.password.value = '';
    session = getSession();
    await enterApp();
    toast('Signed in.', 'ok');
  } catch (error: unknown) {
    const message =
      error instanceof ApiError && error.status === 429
        ? 'Too many sign-in attempts. Wait a few minutes and try again.'
        : error instanceof ApiError
          ? error.message
          : 'Sign-in failed. Check that the server is reachable.';
    dom.loginError.hidden = false;
    dom.loginError.textContent = message;
    dom.password.select();
  } finally {
    dom.loginSubmit.disabled = false;
    dom.loginSubmit.textContent = 'Sign in';
  }
}

async function handleLogout(): Promise<void> {
  dom.logout.disabled = true;
  try {
    await logout();
    showLogin('Signed out.');
    toast('Signed out.', 'info');
  } catch {
    showLogin('Signed out locally.');
  } finally {
    dom.logout.disabled = false;
  }
}

async function bootstrap(): Promise<void> {
  setTheme(initialTheme(), false);
  dom.themeToggle.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    setTheme(next, true);
  });
  dom.navToggle.addEventListener('click', () => {
    setNavOpen(!isNavOpen());
  });
  dom.navBackdrop.addEventListener('click', () => {
    setNavOpen(false, true);
  });
  for (const link of document.querySelectorAll<HTMLAnchorElement>('.nav__link')) {
    link.addEventListener('click', () => {
      const wasOpen = isNavOpen();
      setNavOpen(false);
      if (wasOpen) {
        dom.main.focus({ preventScroll: true });
      }
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isNavOpen()) {
      setNavOpen(false, true);
    }
  });
  window.matchMedia('(min-width: 921px)').addEventListener('change', (event) => {
    if (event.matches) {
      setNavOpen(false);
    }
  });
  dom.loginForm.addEventListener('submit', (event) => {
    void handleLogin(event);
  });
  dom.logout.addEventListener('click', () => {
    void handleLogout();
  });
  window.addEventListener('hashchange', () => {
    void renderRoute();
  });

  try {
    const state = await loadSession();
    if (state?.authenticated) {
      session = getSession();
      showApp();
      if (window.location.hash === '' || window.location.hash === '#/login') {
        history.replaceState(null, '', '#/dashboard');
      }
      await enterApp();
    } else {
      showLogin();
    }
  } catch (error: unknown) {
    showLogin(error instanceof ApiError ? error.message : 'Unable to reach the OpsProbe server.');
  } finally {
    dom.boot.hidden = true;
    dom.main.focus({ preventScroll: true });
  }
}

void bootstrap();

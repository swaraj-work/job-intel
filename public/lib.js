// Small helpers shared by the app and the profile / onboarding screens.
export const $ = (s, el = document) => el.querySelector(s);
export const $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
export const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');

let redirectOnSignOut = true;
// While the account is being deleted, a 401 is expected and must not bounce the page to /login early.
export const setRedirectOnSignOut = (value) => { redirectOnSignOut = value; };

// JSON API call. Pass `body` for JSON, or `raw` plus `type` to send a file as-is.
// Errors carry the HTTP status and the server's error code (e.g. 'ai_required').
export async function api(path, opts = {}) {
  const { body, raw, type, ...rest } = opts;
  const res = await fetch(`/api${path}`, {
    ...rest,
    headers: { 'content-type': raw ? type : 'application/json', ...rest.headers },
    body: raw || (body ? JSON.stringify(body) : undefined),
  });
  if (res.status === 401) {
    if (redirectOnSignOut || path === '/account') location.href = '/login';
    throw new Error('Signed out');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status, code: data.code });
  return data;
}

let toastTimer;
export function toast(msg, action) {
  const t = $('#toast');
  if (!t) return;
  t.innerHTML = esc(msg) + (action ? ` <button>${esc(action.label)}</button>` : '');
  if (action) t.querySelector('button').onclick = () => { action.fn(); t.classList.remove('show'); };
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), action ? 6000 : 2600);
}

export const ago = (iso) => {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');

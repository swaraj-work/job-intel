import { WorkspaceDeletedError } from '../db.js';
import { rateLimit } from './limits.js';

// Runs a (possibly async) route handler and turns thrown errors into JSON responses:
// 410 when the account was deleted mid-request, the error's own `status` if it has one, otherwise 400.
export const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((error) => {
  if (res.headersSent) return;
  const status = error instanceof WorkspaceDeletedError ? 410 : Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 400;
  res.status(status).json({ error: error.message, ...(error.code ? { code: error.code } : {}) });
});

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Per-account limit for one kind of action; responds 429 and returns false when it is exceeded.
export function allow(req, res, key, max, windowMs) {
  if (rateLimit(`action:${req.account.id}:${key}`, max, windowMs)) return true;
  res.status(429).json({ error: 'Please wait before trying again' });
  return false;
}

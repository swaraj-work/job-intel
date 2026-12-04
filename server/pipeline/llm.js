import { createHash } from 'node:crypto';
import { q, getSetting, setSetting, workspaceId } from '../db.js';
import { getConfig } from '../config.js';
import { log } from '../bus.js';
import { claimServiceCall } from '../util/limits.js';
import { appSealer } from '../util/secrets.js';

// Provider-agnostic surface: llm.available(), llm.json(system, prompt, schema), llm.usage().
// Each account can save its own Groq or Gemini key (Profile → AI key); otherwise the server's key is used.
// Without either, callers fall back to their rule-based paths.
// Schemas are written once in Gemini's format and converted for Groq.
export const PROVIDERS = {
  groq: { label: 'Groq', envKey: () => process.env.GROQ_API_KEY || '', defaultModel: () => process.env.GROQ_MODEL || 'openai/gpt-oss-120b' },
  gemini: { label: 'Gemini', envKey: () => process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '', defaultModel: () => process.env.GEMINI_MODEL || 'gemini-2.5-flash' },
};
const PERSONAL_KEY = 'ai_key'; // workspace setting: { provider, model, sealed, last4, savedAt }

class ProviderError extends Error {
  constructor(label, status, message, retryAfterMs) {
    super(`${label} ${status}: ${String(message).slice(0, 200)}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

function serverCredentials() {
  const forced = process.env.LLM_PROVIDER;
  const provider = forced && PROVIDERS[forced]?.envKey() ? forced : Object.keys(PROVIDERS).find((id) => PROVIDERS[id].envKey());
  return provider ? { provider, key: PROVIDERS[provider].envKey(), model: PROVIDERS[provider].defaultModel(), personal: false } : null;
}

function personalCredentials() {
  const saved = workspaceId() && getSetting(PERSONAL_KEY, null);
  if (!saved || !PROVIDERS[saved.provider]) return null;
  try {
    const key = appSealer().unseal(saved.sealed, workspaceId());
    return { provider: saved.provider, key, model: saved.model || PROVIDERS[saved.provider].defaultModel(), personal: true };
  } catch {
    return null; // Unreadable after an APP_SECRET_KEY change: the user must save the key again.
  }
}

const credentials = () => personalCredentials() || serverCredentials();

// ---------- personal keys ----------
export function personalKeyInfo() {
  const saved = getSetting(PERSONAL_KEY, null);
  const server = serverCredentials();
  return {
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, defaultModel: p.defaultModel() })),
    personal: saved ? { provider: saved.provider, model: saved.model || PROVIDERS[saved.provider]?.defaultModel(), last4: saved.last4, savedAt: saved.savedAt, readable: Boolean(personalCredentials()) } : null,
    server: server ? { provider: server.provider, model: server.model } : null,
  };
}

export function validateKeyInput({ provider, key, model }) {
  if (!PROVIDERS[provider]) throw new Error('Choose Groq or Gemini');
  if (typeof key !== 'string' || !/^[\w.-]{20,200}$/.test(key.trim())) throw new Error('That API key does not look valid');
  if (model != null && model !== '' && (typeof model !== 'string' || !/^[\w./:-]{2,80}$/.test(model))) throw new Error('That model name does not look valid');
  return { provider, key: key.trim(), model: model ? model.trim() : PROVIDERS[provider].defaultModel(), personal: true };
}

// One tiny request proves the key and model work before they are saved.
export async function testKey(creds) {
  const { data } = await callProvider(creds, 'Reply with JSON only.', 'Return {"ok": true}.', {
    type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, required: ['ok'],
  }, 0, 300);
  if (data?.ok !== true) throw new Error('The model answered, but not with the expected JSON. Try another model.');
}

export function savePersonalKey(creds) {
  setSetting(PERSONAL_KEY, {
    provider: creds.provider, model: creds.model, sealed: appSealer().seal(creds.key, workspaceId()),
    last4: creds.key.slice(-4), savedAt: new Date().toISOString(),
  });
}

export function removePersonalKey() {
  q.run('DELETE FROM settings WHERE key = ?', PERSONAL_KEY);
}

// ---------- pacing ----------
// Each key gets its own queue, gap and cooldown, so one account's rate limit never blocks another's.
const lanes = new Map();
function laneFor(key) {
  const id = createHash('sha256').update(key).digest('hex').slice(0, 16);
  if (!lanes.has(id)) {
    // Groq's free tier is limited by tokens per minute, so it is paced on what the API says is left.
    lanes.set(id, { chain: Promise.resolve(), nextAt: 0, cooldownUntil: 0, budget: { remaining: null, resetAt: 0 } });
  }
  return lanes.get(id);
}

const today = () => new Date().toISOString().slice(0, 10);

export function usage() {
  const creds = credentials();
  const row = q.get('SELECT * FROM llm_usage WHERE day = ?', today()) || { calls: 0, tokens_in: 0, tokens_out: 0, failures: 0 };
  return {
    provider: creds?.provider || 'none', label: creds ? PROVIDERS[creds.provider].label : null, model: creds?.model || null,
    personal: Boolean(creds?.personal), cap: getConfig().llm.dailyCallCap,
    cooling: creds ? laneFor(creds.key).cooldownUntil > Date.now() : false,
    lastError: getSetting('llm_last_error', null), ...row,
  };
}

export function available() {
  const creds = credentials();
  if (!creds || laneFor(creds.key).cooldownUntil > Date.now()) return false;
  return usage().calls < getConfig().llm.dailyCallCap;
}

function track(tin, tout, failed) {
  q.run(`INSERT INTO llm_usage(day, calls, tokens_in, tokens_out, failures) VALUES(?, 1, ?, ?, ?)
         ON CONFLICT(day) DO UPDATE SET calls = calls + 1, tokens_in = tokens_in + excluded.tokens_in,
         tokens_out = tokens_out + excluded.tokens_out, failures = failures + excluded.failures`, today(), tin, tout, failed ? 1 : 0);
}

export function json(system, prompt, schema, { temperature = 0.1, maxTokens = 8192 } = {}) {
  const creds = credentials();
  if (!creds) return Promise.reject(new Error('No AI key configured'));
  const lane = laneFor(creds.key);
  const run = lane.chain.then(async () => {
    if (!available()) throw new Error('LLM unavailable (cooling down or daily cap reached)');
    // Server keys are shared by every account, so they count against an app-wide daily cap.
    if (!creds.personal) claimServiceCall('llm', 300);
    let wait = lane.nextAt - Date.now();
    if (creds.provider === 'groq' && lane.budget.remaining != null) {
      // Rough size of this call: prompt characters / 4, plus room for the answer.
      const need = Math.ceil((system.length + prompt.length) / 4) + Math.min(maxTokens, 3000);
      if (lane.budget.remaining < need) wait = Math.max(wait, lane.budget.resetAt - Date.now() + 250);
    }
    if (wait > 0) await new Promise((r) => setTimeout(r, Math.min(wait, 70_000)));
    lane.nextAt = Date.now() + (creds.provider === 'groq' ? 1000 : getConfig().llm.minIntervalMs);
    try {
      const { data, tokensIn, tokensOut } = await callProvider(creds, system, prompt, schema, temperature, maxTokens, lane);
      track(tokensIn, tokensOut, false);
      setSetting('llm_last_error', null);
      return data;
    } catch (error) {
      if (error instanceof ProviderError) {
        if (error.status === 429 || error.status === 503) lane.cooldownUntil = Date.now() + (error.retryAfterMs || 90_000);
        else if (error.status >= 400 && error.status < 500) lane.cooldownUntil = Date.now() + 10 * 60_000; // bad key or model: stop, rules take over
      }
      setSetting('llm_last_error', error.message);
      track(0, 0, true);
      log('llm', `Error ${error.message}`);
      throw error;
    }
  });
  lane.chain = run.catch(() => {});
  return run;
}

// Returns { data, tokensIn, tokensOut }. `lane` is optional: a key test has none yet.
function callProvider(creds, system, prompt, schema, temperature, maxTokens, lane) {
  return creds.provider === 'groq'
    ? callGroq(creds, system, prompt, schema, temperature, maxTokens, lane)
    : callGemini(creds, system, prompt, schema, temperature, maxTokens);
}

async function post(url, headers, body) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const res = await fetch(url, { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { res, body: await res.json().catch(() => ({})) };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Groq (OpenAI-compatible chat completions) ----------
// Gemini schema dialect -> JSON Schema: lower-case types, `nullable` becomes a null union.
function toJsonSchema(s) {
  if (!s || typeof s !== 'object') return s;
  const out = {};
  if (s.type) {
    const t = String(s.type).toLowerCase();
    out.type = s.nullable ? [t, 'null'] : t;
  }
  if (s.enum) out.enum = s.nullable ? [...s.enum, null] : s.enum;
  if (s.properties) out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toJsonSchema(v)]));
  if (s.items) out.items = toJsonSchema(s.items);
  if (s.required) out.required = s.required;
  if (s.description) out.description = s.description;
  return out;
}

// "1m26.4s", "4.657s", "250ms" -> milliseconds
function durationMs(v) {
  if (!v) return 0;
  let ms = 0;
  for (const [, n, unit] of String(v).matchAll(/([\d.]+)(ms|s|m|h)/g)) ms += Number(n) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[unit];
  return ms;
}

async function callGroq(creds, system, prompt, schema, temperature, maxTokens, lane) {
  const request = {
    model: creds.model, temperature,
    max_completion_tokens: Math.min(maxTokens, 8192),
    messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
    response_format: schema ? { type: 'json_schema', json_schema: { name: 'result', strict: false, schema: toJsonSchema(schema) } } : { type: 'json_object' },
  };
  // gpt-oss models think before answering; low effort keeps extraction fast and inside the token budget.
  if (/gpt-oss/.test(creds.model)) request.reasoning_effort = 'low';
  const { res, body } = await post('https://api.groq.com/openai/v1/chat/completions', { authorization: `Bearer ${creds.key}` }, request);
  const remaining = res.headers.get('x-ratelimit-remaining-tokens');
  if (lane && remaining != null) lane.budget = { remaining: Number(remaining), resetAt: Date.now() + durationMs(res.headers.get('x-ratelimit-reset-tokens')) };
  if (!res.ok) {
    const retry = Number(res.headers.get('retry-after')) * 1000 || durationMs(res.headers.get('x-ratelimit-reset-tokens'));
    throw new ProviderError('Groq', res.status, body?.error?.message || `HTTP ${res.status}`, retry ? retry + 500 : null);
  }
  return {
    data: parseJsonLoose(body.choices?.[0]?.message?.content || ''),
    tokensIn: body.usage?.prompt_tokens || 0, tokensOut: body.usage?.completion_tokens || 0,
  };
}

// ---------- Gemini ----------
async function callGemini(creds, system, prompt, schema, temperature, maxTokens) {
  const generationConfig = { temperature, maxOutputTokens: maxTokens, responseMimeType: 'application/json' };
  if (schema) generationConfig.responseSchema = schema;
  if (/2\.5-flash/.test(creds.model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  const { res, body } = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(creds.model)}:generateContent`,
    { 'x-goog-api-key': creds.key }, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig,
    });
  if (!res.ok) throw new ProviderError('Gemini', res.status, body?.error?.message || `HTTP ${res.status}`);
  const usageMeta = body.usageMetadata || {};
  return {
    data: parseJsonLoose((body.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('')),
    tokensIn: usageMeta.promptTokenCount || 0, tokensOut: usageMeta.candidatesTokenCount || 0,
  };
}

function parseJsonLoose(raw) {
  // Some models emit non-breaking hyphens (pre‑seed); plain ones keep search and matching working.
  const text = String(raw).replace(/[‐‑‒]/g, '-');
  try { return JSON.parse(text); } catch {}
  const m = text.match(/[[{][\s\S]*[\]}]/);
  if (m) return JSON.parse(m[0]);
  throw new Error('LLM returned non-JSON');
}

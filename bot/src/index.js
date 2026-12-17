/**
 * NovaSkill bot: Telegram webhook -> Google Sheets ("Задача 2").
 * Cloudflare Worker, ES module, zero dependencies.
 *
 * Secrets (wrangler secret put):
 *   TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, GOOGLE_SPREADSHEET_ID,
 *   GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_PRIVATE_KEY
 * KV binding: BOT_KV (idempotency by update_id + rate limit by chat_id).
 */

const SHEET_RANGE = "'Задача 2'!A:D";
const SHEET_SOURCE = 'telegram';
const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';

const MAX_BODY_BYTES = 64 * 1024;
const MAX_TEXT_LENGTH = 256;
const MAX_EMAIL_LENGTH = 254;
const RATE_LIMIT = 10;
const RATE_WINDOW_SEC = 60;
const UPDATE_TTL_SEC = 24 * 60 * 60;
const API_TIMEOUT_MS = 8000;
const RETRY_BACKOFF_MS = 400;

const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const FORBIDDEN_FIRST = new Set(['=', '+', '-', '@', '\t', '\r']);
const CONTROL_RE = /[\s\u0000-\u001F\u007F]/;

export const MSG = {
  welcome: 'Привет! Отправьте один email, например name@example.com',
  invalid: 'Не похоже на email. Отправьте один адрес, например name@example.com',
  saved: (email) => 'Email сохранён: ' + email,
  saveError: 'Не удалось сохранить email, попробуйте через минуту',
  flood: 'Слишком много сообщений. Подождите минуту.',
  nonText: 'Пришлите email текстом, например name@example.com'
};

/* ---------- Чистые хелперы (экспортируются для тестов) ---------- */

export function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i++) {
    diff |= (x[i] || 0) ^ (y[i] || 0);
  }
  return diff === 0;
}

export function normalizeEmail(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_EMAIL_LENGTH) return null;
  if (CONTROL_RE.test(trimmed)) return null;
  const normalized = trimmed.toLowerCase();
  if (FORBIDDEN_FIRST.has(normalized[0])) return null;
  if (!EMAIL_RE.test(normalized)) return null;
  const at = normalized.lastIndexOf('@');
  const local = normalized.slice(0, at);
  const domain = normalized.slice(at + 1);
  if (!local || local.length > 64) return null;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const labels = domain.split('.');
  if (labels.some((l) => !l || l.length > 63)) return null;
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld)) return null;
  return normalized;
}

export function maskEmail(email) {
  if (typeof email !== 'string') return '***';
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  return email[0] + '***' + email.slice(at);
}

export function formatMsk(ms) {
  const d = new Date(ms + 3 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function b64url(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64urlJson(obj) {
  return b64url(new TextEncoder().encode(JSON.stringify(obj)));
}

function pemToPkcs8(pem) {
  const clean = String(pem || '').replace(/\\n/g, '\n').trim();
  const body = clean
    .replace(/-----BEGIN PRIVATE KEY-----/, '')
    .replace(/-----END PRIVATE KEY-----/, '')
    .replace(/\s+/g, '');
  if (!body) throw new Error('empty_private_key');
  const bin = atob(body);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ---------- HTTP ---------- */

function ok() {
  return new Response('ok', { status: 200, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}

function empty(status) {
  return new Response(null, { status });
}

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

function log(obj) {
  console.log(JSON.stringify(obj));
}

async function fetchOnce(url, init, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Один запрос + одна повторная попытка с backoff при сетевой ошибке, 429 или 5xx. */
async function fetchWithRetry(url, init, timeoutMs) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt > 0) await sleep(RETRY_BACKOFF_MS);
    try {
      const res = await fetchOnce(url, init, timeoutMs);
      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        lastError = new Error('http_' + res.status);
        lastError.status = res.status;
        continue;
      }
      return res;
    } catch (e) {
      lastError = e;
    }
  }
  throw lastError || new Error('fetch_failed');
}

/* ---------- Google Sheets ---------- */

let tokenCache = null; // { value, exp } — переживает запросы внутри одного изолята

async function getAccessToken(env, nowSec) {
  if (tokenCache && tokenCache.exp - 60 > nowSec) return tokenCache.value;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToPkcs8(env.GOOGLE_PRIVATE_KEY),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const header = b64urlJson({ alg: 'RS256', typ: 'JWT' });
  const claim = b64urlJson({
    iss: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    scope: GOOGLE_SCOPE,
    aud: GOOGLE_TOKEN_URL,
    iat: nowSec,
    exp: nowSec + 3600
  });
  const unsigned = header + '.' + claim;
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + '.' + b64url(signature);
  const res = await fetchWithRetry(
    GOOGLE_TOKEN_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString()
    },
    API_TIMEOUT_MS
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    const err = new Error('oauth_failed');
    err.status = res.status;
    throw err;
  }
  const ttl = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600;
  tokenCache = { value: data.access_token, exp: nowSec + ttl };
  return tokenCache.value;
}

/** append-only запись строки: RAW + INSERT_ROWS, диапазон — константа. */
async function appendRow(env, row, nowSec) {
  const sheetId = encodeURIComponent(env.GOOGLE_SPREADSHEET_ID);
  const range = encodeURIComponent(SHEET_RANGE);
  const url =
    'https://sheets.googleapis.com/v4/spreadsheets/' + sheetId + '/values/' + range +
    ':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS';
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAccessToken(env, nowSec);
    const res = await fetchWithRetry(
      url,
      {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [row] })
      },
      API_TIMEOUT_MS
    );
    if (res.status === 401 && attempt === 0) {
      tokenCache = null;
      continue;
    }
    if (!res.ok) {
      const err = new Error('sheets_http_' + res.status);
      err.status = res.status;
      throw err;
    }
    await res.json().catch(() => ({}));
    return;
  }
  const err = new Error('sheets_unauthorized');
  err.status = 401;
  throw err;
}

/* ---------- Telegram ---------- */

async function sendMessage(env, chatId, text) {
  const url = 'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/sendMessage';
  try {
    const res = await fetchOnce(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text })
      },
      API_TIMEOUT_MS
    );
    if (!res.ok) log({ evt: 'tg_send_failed', status: res.status, chat_id: chatId });
  } catch (e) {
    log({ evt: 'tg_send_error', chat_id: chatId });
  }
}

/* ---------- KV: идемпотентность и rate limit ---------- */

// Быстрый счётчик в памяти изолята: страхует rate limit, если KV недоступен/тормозит.
const memRate = new Map();

export function resetRateLimitState() {
  memRate.clear();
}

async function isAlreadyProcessed(env, updateId) {
  if (!env.BOT_KV) return false;
  try {
    return (await env.BOT_KV.get('upd:' + updateId)) !== null;
  } catch (e) {
    log({ evt: 'kv_get_error', key: 'upd:' + updateId });
    return false;
  }
}

async function markProcessed(env, updateId) {
  if (!env.BOT_KV) return;
  try {
    await env.BOT_KV.put('upd:' + updateId, '1', { expirationTtl: UPDATE_TTL_SEC });
  } catch (e) {
    log({ evt: 'kv_put_error', key: 'upd:' + updateId });
  }
}

async function checkRateLimit(env, chatId, nowSec) {
  if (!env.BOT_KV) return { allowed: true, notify: false };
  const key = 'rl:' + chatId;
  let state = memRate.get(chatId) || null;
  try {
    const kvState = await env.BOT_KV.get(key, 'json');
    if (kvState && typeof kvState.resetAt === 'number' && nowSec < kvState.resetAt && (!state || kvState.count > state.count)) {
      state = kvState;
    }
  } catch (e) {
    log({ evt: 'kv_get_error', key });
  }
  if (!state || typeof state.resetAt !== 'number' || nowSec >= state.resetAt) {
    state = { count: 0, resetAt: nowSec + RATE_WINDOW_SEC };
  }
  state.count += 1;
  memRate.set(chatId, state);
  if (memRate.size > 10000) memRate.clear();
  // Cloudflare KV требует expirationTtl >= 60 секунд
  const ttl = Math.max(60, state.resetAt - nowSec + 5);
  try {
    await env.BOT_KV.put(key, JSON.stringify(state), { expirationTtl: ttl });
  } catch (e) {
    log({ evt: 'kv_put_error', key });
  }
  if (state.count <= RATE_LIMIT) return { allowed: true, notify: false };
  return { allowed: false, notify: state.count === RATE_LIMIT + 1 };
}

/* ---------- Обработчики ---------- */

async function handleWebhook(request, env) {
  const headerSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!env.TELEGRAM_WEBHOOK_SECRET || !timingSafeEqualStr(headerSecret, env.TELEGRAM_WEBHOOK_SECRET)) {
    return empty(401);
  }
  const declaredLength = Number(request.headers.get('Content-Length') || 0);
  if (declaredLength > MAX_BODY_BYTES) return empty(413);
  let raw;
  try {
    raw = await request.text();
  } catch (e) {
    return empty(400);
  }
  if (raw.length > MAX_BODY_BYTES) return empty(413);
  let update;
  try {
    update = JSON.parse(raw);
  } catch (e) {
    return empty(400);
  }
  if (!update || typeof update !== 'object' || !Number.isInteger(update.update_id)) return ok();

  const updateId = update.update_id;
  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);

  if (await isAlreadyProcessed(env, updateId)) return ok();

  const message = update.message;
  if (!message || typeof message !== 'object') return ok(); // edited_message, channel_post, callback_query и т.п.
  if (message.from && message.from.is_bot) return ok();
  const chatId = message.chat && message.chat.id;
  if (typeof chatId !== 'number') return ok();

  const rate = await checkRateLimit(env, chatId, nowSec);
  if (!rate.allowed) {
    if (rate.notify) await sendMessage(env, chatId, MSG.flood);
    await markProcessed(env, updateId);
    log({ evt: 'rate_limited', update_id: updateId, chat_id: chatId });
    return ok();
  }

  if (typeof message.text !== 'string') {
    await sendMessage(env, chatId, MSG.nonText);
    await markProcessed(env, updateId);
    log({ evt: 'non_text', update_id: updateId, chat_id: chatId });
    return ok();
  }

  const trimmed = message.text.trim();

  if (trimmed.length <= MAX_TEXT_LENGTH && trimmed.startsWith('/')) {
    const command = trimmed.split(/[\s@]/)[0].toLowerCase();
    if (command === '/start' || command === '/help') {
      await sendMessage(env, chatId, MSG.welcome);
      await markProcessed(env, updateId);
      log({ evt: 'command', cmd: command, update_id: updateId, chat_id: chatId });
      return ok();
    }
  }

  const email = trimmed.length <= MAX_TEXT_LENGTH ? normalizeEmail(trimmed) : null;
  if (!email) {
    await sendMessage(env, chatId, MSG.invalid);
    await markProcessed(env, updateId);
    log({ evt: 'invalid_email', update_id: updateId, chat_id: chatId });
    return ok();
  }

  const row = [formatMsk(nowMs), email, SHEET_SOURCE, String(updateId)];
  try {
    await appendRow(env, row, nowSec);
  } catch (e) {
    log({ evt: 'sheets_error', update_id: updateId, chat_id: chatId, email: maskEmail(email), status: e.status || 0 });
    await sendMessage(env, chatId, MSG.saveError);
    return empty(500); // Telegram повторит доставку; идемпотентность по update_id не даст дубль
  }

  await sendMessage(env, chatId, MSG.saved(email));
  await markProcessed(env, updateId);
  log({ evt: 'saved', update_id: updateId, chat_id: chatId, email: maskEmail(email) });
  return ok();
}

/** Служебный роут: setWebhook + getWebhookInfo. Защищён тем же секретом, что и webhook. */
async function handleAdminSetup(request, env, url) {
  const given = request.headers.get('X-Admin-Secret') || '';
  if (!env.TELEGRAM_WEBHOOK_SECRET || !timingSafeEqualStr(given, env.TELEGRAM_WEBHOOK_SECRET)) {
    return empty(401);
  }
  const api = 'https://api.telegram.org/bot' + env.TELEGRAM_BOT_TOKEN + '/';
  const webhookUrl = url.origin + '/webhook/telegram';
  let setResult = { ok: false, description: null };
  try {
    const res = await fetchOnce(
      api + 'setWebhook',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: webhookUrl,
          secret_token: env.TELEGRAM_WEBHOOK_SECRET,
          allowed_updates: ['message'],
          drop_pending_updates: true
        })
      },
      API_TIMEOUT_MS
    );
    const data = await res.json().catch(() => ({}));
    setResult = { ok: data.ok === true, description: data.description || null };
  } catch (e) {
    log({ evt: 'set_webhook_error' });
  }
  let info = {};
  try {
    const res = await fetchOnce(api + 'getWebhookInfo', { method: 'GET' }, API_TIMEOUT_MS);
    const data = await res.json().catch(() => ({}));
    info = data.result || {};
  } catch (e) {
    log({ evt: 'get_webhook_info_error' });
  }
  return jsonResponse({
    set_webhook: setResult.ok,
    description: setResult.description,
    webhook: {
      url: info.url || null,
      pending_update_count: info.pending_update_count ?? null,
      last_error_message: info.last_error_message || null,
      allowed_updates: info.allowed_updates || null
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/webhook/telegram') {
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
      return handleWebhook(request, env);
    }
    if (url.pathname === '/admin/setup') {
      if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST' } });
      return handleAdminSetup(request, env, url);
    }
    return new Response('Not Found', { status: 404 });
  }
};

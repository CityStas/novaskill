import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import worker, { resetRateLimitState } from '../src/index.js';

const SECRET = 'test-webhook-secret-0123456789abcdef';
const SHEET_ID = 'sheet-id-123';
const BOT_TOKEN = '123:TEST-TOKEN';

const { privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});

function makeEnv(overrides = {}) {
  resetRateLimitState();
  const kvStore = new Map();
  const kv = {
    async get(key, type) {
      const v = kvStore.get(key);
      if (v === undefined) return null;
      if (type === 'json') { try { return JSON.parse(v); } catch { return null; } }
      return v;
    },
    async put(key, value, opts = {}) {
      // как в реальном Cloudflare KV: expirationTtl < 60 → ошибка
      if (opts.expirationTtl !== undefined && opts.expirationTtl < 60) {
        throw new Error('expiration_ttl must be at least 60 seconds');
      }
      kvStore.set(key, String(value));
    },
    async delete(key) { kvStore.delete(key); }
  };
  return {
    env: {
      TELEGRAM_BOT_TOKEN: BOT_TOKEN,
      TELEGRAM_WEBHOOK_SECRET: SECRET,
      GOOGLE_SPREADSHEET_ID: SHEET_ID,
      GOOGLE_SERVICE_ACCOUNT_EMAIL: 'bot@test.iam.gserviceaccount.com',
      GOOGLE_PRIVATE_KEY: privateKey,
      BOT_KV: kv,
      ...overrides
    },
    kvStore
  };
}

function mockFetch(handlers = {}) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const entry = { url: u, method: init.method || 'GET', headers: init.headers || {}, body: init.body };
    calls.push(entry);
    if (u === 'https://oauth2.googleapis.com/token') {
      if (handlers.oauth) return handlers.oauth(u, init);
      return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('sheets.googleapis.com')) {
      if (handlers.sheets) return handlers.sheets(u, init);
      return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('api.telegram.org')) {
      if (handlers.telegram) return handlers.telegram(u, init);
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

function updateReq(update, secret = SECRET) {
  const headers = { 'Content-Type': 'application/json' };
  if (secret !== null) headers['X-Telegram-Bot-Api-Secret-Token'] = secret;
  return new Request('https://novaskill-bot.example.workers.dev/webhook/telegram', {
    method: 'POST',
    headers,
    body: JSON.stringify(update)
  });
}

const msgUpdate = (id, text, extra = {}) => ({
  update_id: id,
  message: { message_id: id, date: 1765980000, chat: { id: 777, type: 'private' }, from: { id: 777, is_bot: false }, ...(text === null ? {} : { text }), ...extra }
});

const tgTexts = (calls) => calls.filter((c) => c.url.includes('api.telegram.org/bot' + BOT_TOKEN + '/sendMessage')).map((c) => JSON.parse(c.body).text);
const sheetCalls = (calls) => calls.filter((c) => c.url.includes('sheets.googleapis.com'));
const sheetRows = (calls) => sheetCalls(calls).map((c) => JSON.parse(c.body).values[0]);

test('без/с неверным секретом → 401, таблица и Telegram не вызываются', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    const r1 = await worker.fetch(updateReq(msgUpdate(1, 'test@example.com'), null), env);
    assert.equal(r1.status, 401);
    const r2 = await worker.fetch(updateReq(msgUpdate(2, 'test@example.com'), 'wrong'), env);
    assert.equal(r2.status, 401);
    assert.equal(m.calls.length, 0);
  } finally { m.restore(); }
});

test('GET /webhook/telegram → 405, мусор в теле → 400, неизвестный путь → 404', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    const get = await worker.fetch(new Request('https://x.workers.dev/webhook/telegram'), env);
    assert.equal(get.status, 405);
    const bad = await worker.fetch(new Request('https://x.workers.dev/webhook/telegram', { method: 'POST', headers: { 'X-Telegram-Bot-Api-Secret-Token': SECRET }, body: '{not json' }), env);
    assert.equal(bad.status, 400);
    const nf = await worker.fetch(new Request('https://x.workers.dev/other'), env);
    assert.equal(nf.status, 404);
  } finally { m.restore(); }
});

test('/start и /help → приветствие, в таблицу не пишется', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    for (const [id, cmd] of [[10, '/start'], [11, '/help'], [12, '/start@iloyou1620_bot']]) {
      const r = await worker.fetch(updateReq(msgUpdate(id, cmd)), env);
      assert.equal(r.status, 200);
    }
    assert.equal(sheetCalls(m.calls).length, 0);
    const texts = tgTexts(m.calls);
    assert.equal(texts.length, 3);
    texts.forEach((t) => assert.ok(t.includes('name@example.com')));
    // без parse_mode
    m.calls.filter((c) => c.url.includes('sendMessage')).forEach((c) => assert.equal(JSON.parse(c.body).parse_mode, undefined));
  } finally { m.restore(); }
});

test('валидный email → append RAW+INSERT_ROWS в «Задача 2», строка из 4 полей, подтверждение', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    const r = await worker.fetch(updateReq(msgUpdate(20, '  Test@Example.COM  ')), env);
    assert.equal(r.status, 200);
    const sc = sheetCalls(m.calls);
    assert.equal(sc.length, 1);
    assert.ok(sc[0].url.includes('/v4/spreadsheets/' + SHEET_ID + '/values/'));
    assert.ok(sc[0].url.includes(encodeURIComponent("'Задача 2'!A:D")));
    assert.ok(sc[0].url.includes('valueInputOption=RAW'));
    assert.ok(sc[0].url.includes('insertDataOption=INSERT_ROWS'));
    assert.equal(sc[0].method, 'POST');
    const row = sheetRows(m.calls)[0];
    assert.equal(row.length, 4);
    assert.match(row[0], /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    assert.equal(row[1], 'test@example.com');
    assert.equal(row[2], 'telegram');
    assert.equal(row[3], '20');
    assert.deepEqual(tgTexts(m.calls), ['Email сохранён: test@example.com']);
  } finally { m.restore(); }
});

test('невалидный ввод и инъекции → подсказка, в таблицу не пишется', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    const bads = ['abc', 'a@b', 'a@b.c', 'a@b.com, c@d.com', 'a@b.com c@d.com', 'x'.repeat(300) + '@example.com', '=1+1@x.com', '+1@x.com', '@x.com', '-1@x.com'];
    let id = 100;
    for (const bad of bads) {
      const r = await worker.fetch(updateReq(msgUpdate(id++, bad)), env);
      assert.equal(r.status, 200, 'статус для ' + bad.slice(0, 20));
    }
    assert.equal(sheetCalls(m.calls).length, 0, 'в таблицу ничего не записано');
    const texts = tgTexts(m.calls);
    assert.equal(texts.length, bads.length);
    texts.forEach((t) => assert.equal(t, 'Не похоже на email. Отправьте один адрес, например name@example.com'));
  } finally { m.restore(); }
});

test('не-текст (фото/стикер) → подсказка, без записи; прочие типы update игнорируются с 200', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    const photo = { update_id: 200, message: { message_id: 1, chat: { id: 777, type: 'private' }, from: { id: 777, is_bot: false }, photo: [{ file_id: 'x' }] } };
    const r1 = await worker.fetch(updateReq(photo), env);
    assert.equal(r1.status, 200);
    assert.equal(sheetCalls(m.calls).length, 0);
    assert.deepEqual(tgTexts(m.calls), ['Пришлите email текстом, например name@example.com']);

    const edited = { update_id: 201, edited_message: { message_id: 1, chat: { id: 777 }, text: 'test@example.com' } };
    const cb = { update_id: 202, callback_query: { id: '1', from: { id: 777 }, data: 'x' } };
    const member = { update_id: 203, my_chat_member: { chat: { id: 777 } } };
    for (const u of [edited, cb, member]) {
      const r = await worker.fetch(updateReq(u), env);
      assert.equal(r.status, 200);
    }
    assert.equal(sheetCalls(m.calls).length, 0);
    assert.equal(tgTexts(m.calls).length, 1);
  } finally { m.restore(); }
});

test('идемпотентность: повторный update_id не создаёт вторую строку и не отвечает повторно', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    const u = msgUpdate(300, 'dup@example.com');
    const r1 = await worker.fetch(updateReq(u), env);
    const r2 = await worker.fetch(updateReq(u), env);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    assert.equal(sheetCalls(m.calls).length, 1, 'должен быть один append');
    assert.equal(tgTexts(m.calls).length, 1, 'должно быть одно подтверждение');
  } finally { m.restore(); }
});

test('ошибка Sheets → HTTP 500, пользователю generic-ответ; после повтора запись проходит', async () => {
  const { env } = makeEnv();
  let sheetsFail = true;
  const m = mockFetch({
    sheets: () => sheetsFail
      ? new Response(JSON.stringify({ error: { code: 500, message: 'backendError' } }), { status: 500 })
      : new Response(JSON.stringify({ updates: {} }), { status: 200 })
  });
  try {
    const u = msgUpdate(400, 'retry@example.com');
    const r1 = await worker.fetch(updateReq(u), env);
    assert.equal(r1.status, 500);
    const texts1 = tgTexts(m.calls);
    assert.deepEqual(texts1, ['Не удалось сохранить email, попробуйте через минуту']);
    const body = await r1.text();
    assert.ok(!body.includes('backendError') && !body.includes('google'), 'ответ не раскрывает детали');

    sheetsFail = false;
    const r2 = await worker.fetch(updateReq(u), env);
    assert.equal(r2.status, 200);
    assert.equal(sheetCalls(m.calls).length >= 3, true, 'были retry внутри append');
    assert.ok(tgTexts(m.calls).includes('Email сохранён: retry@example.com'));
  } finally { m.restore(); }
});

test('rate limit: 10 сообщений/мин на chat_id; 11-е — без записи, одно предупреждение, дальше тишина', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  try {
    for (let i = 0; i < 10; i++) {
      const r = await worker.fetch(updateReq(msgUpdate(500 + i, `u${i}@example.com`)), env);
      assert.equal(r.status, 200);
    }
    assert.equal(sheetCalls(m.calls).length, 10);
    assert.equal(tgTexts(m.calls).length, 10);

    const r11 = await worker.fetch(updateReq(msgUpdate(510, 'u10@example.com')), env);
    assert.equal(r11.status, 200);
    assert.equal(sheetCalls(m.calls).length, 10, '11-е сообщение не пишется');
    assert.equal(tgTexts(m.calls).length, 11);
    assert.equal(tgTexts(m.calls)[10], 'Слишком много сообщений. Подождите минуту.');

    const r12 = await worker.fetch(updateReq(msgUpdate(511, 'u11@example.com')), env);
    assert.equal(r12.status, 200);
    assert.equal(sheetCalls(m.calls).length, 10);
    assert.equal(tgTexts(m.calls).length, 11, '12-е — молча');

    // другой чат не затронут лимитом
    const other = { update_id: 512, message: { message_id: 1, chat: { id: 888, type: 'private' }, from: { id: 888, is_bot: false }, text: 'other@example.com' } };
    await worker.fetch(updateReq(other), env);
    assert.equal(sheetCalls(m.calls).length, 11);
  } finally { m.restore(); }
});

test('логи не содержат токен, ключ и полный email', async () => {
  const { env } = makeEnv();
  const m = mockFetch();
  const lines = [];
  const origLog = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    await worker.fetch(updateReq(msgUpdate(600, 'secret.user@example.com')), env);
  } finally {
    console.log = origLog;
    m.restore();
  }
  const all = lines.join('\n');
  assert.ok(all.includes('s***@example.com'), 'маскированный email в логе: ' + all);
  assert.ok(!all.includes('secret.user@example.com'));
  assert.ok(!all.includes(BOT_TOKEN));
  assert.ok(!all.includes('PRIVATE KEY'));
  assert.ok(!all.includes('ya29.test'));
});

test('/admin/setup: без секрета 401, с секретом вызывает setWebhook с secret_token и allowed_updates=[message]', async () => {
  const { env } = makeEnv();
  const m = mockFetch({
    telegram: (u) => {
      if (u.endsWith('/setWebhook')) return new Response(JSON.stringify({ ok: true, result: true, description: 'Webhook was set' }), { status: 200 });
      if (u.endsWith('/getWebhookInfo')) return new Response(JSON.stringify({ ok: true, result: { url: 'https://novaskill-bot.example.workers.dev/webhook/telegram', pending_update_count: 0, allowed_updates: ['message'] } }), { status: 200 });
      return new Response('{}', { status: 404 });
    }
  });
  try {
    const noAuth = await worker.fetch(new Request('https://novaskill-bot.example.workers.dev/admin/setup', { method: 'POST' }), env);
    assert.equal(noAuth.status, 401);
    assert.equal(m.calls.length, 0);

    const res = await worker.fetch(new Request('https://novaskill-bot.example.workers.dev/admin/setup', { method: 'POST', headers: { 'X-Admin-Secret': SECRET } }), env);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.set_webhook, true);
    assert.equal(data.webhook.url, 'https://novaskill-bot.example.workers.dev/webhook/telegram');
    const setCall = m.calls.find((c) => c.url.endsWith('/setWebhook'));
    const payload = JSON.parse(setCall.body);
    assert.equal(payload.url, 'https://novaskill-bot.example.workers.dev/webhook/telegram');
    assert.equal(payload.secret_token, SECRET);
    assert.deepEqual(payload.allowed_updates, ['message']);
    assert.equal(payload.drop_pending_updates, true);
    assert.ok(!JSON.stringify(data).includes(SECRET), 'ответ не содержит секрет');
  } finally { m.restore(); }
});

test('rate limit срабатывает, даже если KV put падает (fallback в памяти изолята)', async () => {
  const { env } = makeEnv();
  env.BOT_KV = { async get() { return null; }, async put() { throw new Error('kv down'); } };
  const m = mockFetch();
  try {
    for (let i = 0; i < 12; i++) {
      const r = await worker.fetch(updateReq(msgUpdate(700 + i, 'abc')), env);
      assert.equal(r.status, 200);
    }
    const texts = tgTexts(m.calls);
    assert.equal(texts.length, 11, '10 отказов + 1 предупреждение о лимите, 12-е молча');
    assert.equal(texts[10], 'Слишком много сообщений. Подождите минуту.');
    assert.equal(sheetCalls(m.calls).length, 0);
  } finally { m.restore(); }
});

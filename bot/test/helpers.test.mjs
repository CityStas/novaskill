import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeEmail, timingSafeEqualStr, maskEmail, formatMsk, MSG } from '../src/index.js';

test('normalizeEmail: валидные адреса и нормализация', () => {
  assert.equal(normalizeEmail('test@example.com'), 'test@example.com');
  assert.equal(normalizeEmail('  Test@Example.COM  '), 'test@example.com');
  assert.equal(normalizeEmail('user.name+tag@sub.example.co.uk'), 'user.name+tag@sub.example.co.uk');
  assert.equal(normalizeEmail('A@B.IO'), 'a@b.io');
});

test('normalizeEmail: невалидные адреса (SPEC 2.5.4)', () => {
  for (const bad of [
    '', '   ', 'abc', 'a@b', 'a@b.c', 'a@b..com', '.a@b.com', 'a.@b.com', 'a..b@c.com',
    'a@b.com, c@d.com', 'a@b.com c@d.com', 'a@b.com;c@d.com', 'a@-b.com', 'a@b-.com', 'a@b.com.',
    'a'.repeat(65) + '@example.com',
    'a@' + 'b'.repeat(64) + '.com'
  ]) {
    assert.equal(normalizeEmail(bad), null, 'должен быть отклонён: ' + JSON.stringify(bad.slice(0, 40)));
  }
  assert.equal(normalizeEmail('a'.repeat(250) + '@example.com'), null, 'длиннее 254');
  assert.equal(normalizeEmail('x'.repeat(251) + '@a.io'), null, 'длиннее 254 (2)');
  assert.equal(normalizeEmail('a@b.com\n'), 'a@b.com', 'перевод строки по краям обрезается trim');
  assert.equal(normalizeEmail('a@b.com\nb@c.com'), null, 'перевод строки внутри — отказ');
});

test('normalizeEmail: формульная инъекция отклоняется (SPEC 2.5.5)', () => {
  for (const bad of ['=1+1@x.com', '+1@x.com', '-1@x.com', '@x.com', '=@x.com', '=cmd|\' /C calc\'!A0@x.com']) {
    assert.equal(normalizeEmail(bad), null, 'инъекция должна быть отклонена: ' + JSON.stringify(bad));
  }
  // ведущие таб/CR снимаются trim до проверки, остаётся безопасный адрес без спецсимволов в начале
  assert.equal(normalizeEmail('\t1@x.com'), '1@x.com');
  assert.equal(normalizeEmail('\r1@x.com'), '1@x.com');
});

test('timingSafeEqualStr', () => {
  assert.equal(timingSafeEqualStr('secret-123', 'secret-123'), true);
  assert.equal(timingSafeEqualStr('secret-123', 'secret-124'), false);
  assert.equal(timingSafeEqualStr('secret', 'secret-longer'), false);
  assert.equal(timingSafeEqualStr('', ''), false);
  assert.equal(timingSafeEqualStr('', 'abc'), false);
  assert.equal(timingSafeEqualStr(null, 'abc'), false);
});

test('maskEmail: в лог не попадает полный адрес', () => {
  assert.equal(maskEmail('test@example.com'), 't***@example.com');
  assert.equal(maskEmail('a@b.io'), 'a***@b.io');
  assert.equal(maskEmail('no-at-sign'), '***');
});

test('formatMsk: МСК = UTC+3, формат YYYY-MM-DD HH:mm:ss', () => {
  assert.equal(formatMsk(Date.UTC(2026, 11, 17, 12, 34, 56)), '2026-12-17 15:34:56');
  assert.equal(formatMsk(Date.UTC(2026, 11, 17, 22, 0, 5)), '2026-12-18 01:00:05');
  assert.equal(formatMsk(Date.UTC(2026, 0, 1, 0, 0, 0)), '2026-01-01 03:00:00');
});

test('шаблоны ответов соответствуют SPEC §5.2', () => {
  assert.equal(MSG.saved('name@example.com'), 'Email сохранён: name@example.com');
  assert.equal(MSG.invalid, 'Не похоже на email. Отправьте один адрес, например name@example.com');
  assert.equal(MSG.saveError, 'Не удалось сохранить email, попробуйте через минуту');
  assert.equal(MSG.flood, 'Слишком много сообщений. Подождите минуту.');
  assert.ok(MSG.welcome.includes('name@example.com'));
});

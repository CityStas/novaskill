/**
 * Проверка расчётов assets/data.js против SPEC.md §4.3 (пункт PLAN 1.1.2).
 * Запуск: node scripts/verify-data.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const data = require('../assets/data.js');
const texts = data.texts;

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  OK   ' + name);
  } catch (err) {
    failed++;
    console.error('  FAIL ' + name + ' — ' + err.message);
  }
}

function approx(actual, expected, eps = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= eps, 'получено ' + actual + ', ожидалось ' + expected);
}

console.log('\n[1] Исходные данные §4.2');
check('периоды: 92/9, 127/14, 176/18', () => {
  assert.deepStrictEqual(
    data.periodsRaw.map((p) => [p.warm, p.hot]),
    [[92, 9], [127, 14], [176, 18]]
  );
});
check('поток: 64 %, 7 дней, 2 дня, 420/690/86', () => {
  assert.strictEqual(data.flow.eveningSharePct, 64);
  assert.strictEqual(data.flow.daysPerWeek, 7);
  assert.strictEqual(data.flow.peakDurationDays, 2);
  assert.strictEqual(data.flow.launchAvgContacts, 420);
  assert.strictEqual(data.flow.launchMaxContacts, 690);
  assert.strictEqual(data.flow.launchPeakHot, 86);
});
check('аутсорс: 12 / 9,2 / 96 / 118 / 128 / 6,2', () => {
  assert.strictEqual(data.outsource.headcount, 12);
  assert.strictEqual(data.outsource.inShift, 9.2);
  assert.strictEqual(data.outsource.callsPerManager, 96);
  assert.strictEqual(data.outsource.messagesPerManager, 118);
  assert.strictEqual(data.outsource.phoneMinutesPerManager, 128);
  assert.strictEqual(data.outsource.activityHoursPerManager, 6.2);
});
check('скорость: 8 ч 40 мин, 6 %, 34 %, 65 %', () => {
  assert.strictEqual(data.speed.medianFirstTouch.totalMinutes, 520);
  assert.strictEqual(data.speed.within15MinPct, 6);
  assert.strictEqual(data.speed.within3WorkHoursPct, 34);
  assert.strictEqual(data.speed.autoFirstPct, 65);
});
check('воронка: тёплые 64/18/7, горячие 82/61/43', () => {
  assert.deepStrictEqual(data.funnels.warm.pct, [64, 18, 7]);
  assert.deepStrictEqual(data.funnels.hot.pct, [82, 61, 43]);
});

console.log('\n[2] Производные §4.3');
check('рост июнь→август: тёплые +91 %, горячие +100 %, всего +92 %', () => {
  const aug = data.getPeriod('august');
  assert.strictEqual(aug.growth.warmPct, 91);
  assert.strictEqual(aug.growth.hotPct, 100);
  assert.strictEqual(aug.growth.totalPct, 92);
});
check('рост по месяцам: июль +38/+56/+40, июнь 0/0/0', () => {
  const june = data.getPeriod('june');
  const july = data.getPeriod('july');
  assert.deepStrictEqual([june.growth.warmPct, june.growth.hotPct, june.growth.totalPct], [0, 0, 0]);
  assert.deepStrictEqual([july.growth.warmPct, july.growth.hotPct, july.growth.totalPct], [38, 56, 40]);
});
check('оплаты за 14 дней в день: 10,3 / 14,9 / 20,1', () => {
  assert.deepStrictEqual(data.periods.map((p) => p.paidPerDay), [10.3, 14.9, 20.1]);
});
check('нагрузка при 9,2: 11,0 / 15,3 / 21,1', () => {
  assert.deepStrictEqual(data.periods.map((p) => p.loadAtBase), [11.0, 15.3, 21.1]);
});
check('тёплых на 1 горячую: 10,2 / 9,1 / 9,8', () => {
  assert.deepStrictEqual(data.periods.map((p) => p.warmPerHot), [10.2, 9.1, 9.8]);
});
check('всего контактов/день: 101 / 141 / 194', () => {
  assert.deepStrictEqual(data.periods.map((p) => p.total), [101, 141, 194]);
});
check('штат: 48/7=6,86→7; 5/2=9,6→10; резерв=10,43→11', () => {
  approx(data.staffing.needInShift.raw, 48 / 7, 1e-9);
  assert.strictEqual(data.staffing.needInShift.value, 7);
  approx(data.staffing.base5x2.raw, 9.6, 1e-9);
  assert.strictEqual(data.staffing.base5x2.value, 10);
  approx(data.staffing.withReserve.raw, 10.434782608695652, 1e-9);
  assert.strictEqual(data.staffing.withReserve.value, 11);
  approx(data.staffing.reserveRatio, 12 / 9.2, 1e-9);
});
check('пики: 2,39× / 3,92× / 4,78×, 229 ч, 33 менеджера', () => {
  assert.strictEqual(data.peak.avgLaunchMultiplier, 2.39);
  assert.strictEqual(data.peak.maxLaunchMultiplier, 3.92);
  assert.strictEqual(data.peak.peakHotMultiplier, 4.78);
  assert.strictEqual(data.peak.peakUsefulHours, 229);
  assert.strictEqual(data.peak.peakManagersInShift, 33);
});

console.log('\n[3] Слайдер «менеджеров в смене» — контрольные точки §4.3(f)');
check('M=6 → 114 %, дефицит', () => {
  const s = data.scenarioFor('august', 6);
  assert.strictEqual(s.loadPct, 114);
  assert.strictEqual(s.status, 'deficit');
});
check('M=7 → 98 %, баланс', () => {
  const s = data.scenarioFor('august', 7);
  assert.strictEqual(s.loadPct, 98);
  assert.strictEqual(s.status, 'balance');
});
check('M=8 → 86 %, баланс', () => {
  const s = data.scenarioFor('august', 8);
  assert.strictEqual(s.loadPct, 86);
  assert.strictEqual(s.status, 'balance');
});
check('M=9 → 76 %, резерв', () => {
  const s = data.scenarioFor('august', 9);
  assert.strictEqual(s.loadPct, 76);
  assert.strictEqual(s.status, 'reserve');
});
check('M=12 → 57 %, резерв', () => {
  const s = data.scenarioFor('august', 12);
  assert.strictEqual(s.loadPct, 57);
  assert.strictEqual(s.status, 'reserve');
});
check('весь диапазон 5–12: дефицит ≤6, баланс 7–8, резерв ≥9', () => {
  for (let m = 5; m <= 12; m++) {
    const expected = m <= 6 ? 'deficit' : m <= 8 ? 'balance' : 'reserve';
    assert.strictEqual(data.scenarioFor('august', m).status, expected, 'M=' + m);
  }
});
check('нагрузка на человека в сценарии: август M=9 → 21,6; июнь M=9 → 11,2', () => {
  assert.strictEqual(data.scenarioFor('august', 9).contactsPerManager, 21.6);
  assert.strictEqual(data.scenarioFor('june', 9).contactsPerManager, 11.2);
});

console.log('\n[4] Воронка: абсолютные значения и конверсия');
check('тёплые, июнь: 58,9 / 16,6 / 6,4 в день; конверсия 28,1 % и 38,9 %', () => {
  const f = data.funnelFor('june', 'warm');
  assert.deepStrictEqual(f.stages.map((s) => s.countPerDay), [58.9, 16.6, 6.4]);
  assert.deepStrictEqual(f.stages.map((s) => s.convFromPrevPct), [null, 28.1, 38.9]);
  assert.strictEqual(f.overallConversionPct, 10.9);
});
check('тёплые, август: 112,6 / 31,7 / 12,3 в день', () => {
  const f = data.funnelFor('august', 'warm');
  assert.deepStrictEqual(f.stages.map((s) => s.countPerDay), [112.6, 31.7, 12.3]);
});
check('горячие, август: 14,8 / 11,0 / 7,7 в день; конверсия 74,4 % и 70,5 %', () => {
  const f = data.funnelFor('august', 'hot');
  assert.deepStrictEqual(f.stages.map((s) => s.countPerDay), [14.8, 11.0, 7.7]);
  assert.deepStrictEqual(f.stages.map((s) => s.convFromPrevPct), [null, 74.4, 70.5]);
  assert.strictEqual(f.overallConversionPct, 52.4);
});

console.log('\n[5] Тексты и рекомендация §4.8');
check('краткий вывод — 2–4 предложения', () => {
  const n = texts.conclusion.summary.length;
  assert.ok(n >= 2 && n <= 4, 'предложений: ' + n);
});
check('вывод содержит ключевые цифры', () => {
  const s = texts.conclusion.sheetSummary;
  ['+91', '+100', '12', '9,2', '8 ч 40 мин', '6 %', '65 %', '7', '10', '11', '64 %', '420–690', '86'].forEach((needle) => {
    assert.ok(s.indexOf(needle) !== -1, 'нет «' + needle + '» в выводе');
  });
});
check('рекомендация содержит этапы и риски', () => {
  assert.ok(texts.conclusion.steps.length >= 3);
  assert.ok(texts.conclusion.risks.length >= 3);
  assert.ok(texts.conclusion.why.length > 50);
});
check('в data.js нет секретов и внешних URL', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'assets', 'data.js'), 'utf8');
  assert.ok(!/BOT_TOKEN|PRIVATE_KEY|service[-_]?account|AIza|Bearer\s/i.test(src), 'найден секретоподобный фрагмент');
  assert.ok(!/https?:\/\//i.test(src), 'найден внешний URL');
});

console.log('\nИтого: ' + passed + ' OK, ' + failed + ' FAIL\n');
process.exit(failed ? 1 : 0);

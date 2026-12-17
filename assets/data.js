/**
 * NovaSkill - единый источник цифр, формул и текстов лендинга-отчёта (Задача №1).
 *
 * Источник данных: SPEC.md §4.2-4.3 и §4.8 (сверено с 1.jpg-3.jpg).
 * Модуль без зависимостей: в браузере доступен как window.NovaData,
 * в Node - через require() для скрипта проверки scripts/verify-data.js.
 * Секретов и внешних запросов нет.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.NovaData = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Вспомогательные функции округления
   * ------------------------------------------------------------------ */

  function round1(value) {
    return Math.round((value + Number.EPSILON) * 10) / 10;
  }

  function round2(value) {
    return Math.round((value + Number.EPSILON) * 100) / 100;
  }

  function roundInt(value) {
    return Math.round(value + Number.EPSILON);
  }

  function ceilPeople(value) {
    return Math.ceil(value - 1e-9);
  }

  /* ------------------------------------------------------------------ *
   *  §4.2 Исходные данные
   * ------------------------------------------------------------------ */

  // Поток обращений и горячих заявок в день (июнь-август 2026)
  var PERIODS_RAW = [
    { id: 'june', label: 'Июнь', short: 'Июн', warm: 92, hot: 9 },
    { id: 'july', label: 'Июль', short: 'Июл', warm: 127, hot: 14 },
    { id: 'august', label: 'Август', short: 'Авг', warm: 176, hot: 18 }
  ];

  // Доли оплативших за 14 дней (воронка, §4.2)
  var WARM_FINAL_RATE = 0.07; // 7 из 100 тёплых
  var HOT_FINAL_RATE = 0.43;  // 43 из 100 горячих

  // Текущая аутсорсинговая команда
  var OUTSOURCE = {
    headcount: 12,
    inShift: 9.2,
    callsPerManager: 96,
    messagesPerManager: 118,
    phoneMinutesPerManager: 128,
    activityHoursPerManager: 6.2,
    reserveRatio: 12 / 9.2
  };

  // Когда приходит поток
  var FLOW = {
    eveningSharePct: 64,
    eveningWindow: '18:30-22:30',
    daysPerWeek: 7,
    peakDurationDays: 2,
    launchAvgContacts: 420,
    launchMaxContacts: 690,
    launchPeakHot: 86
  };

  // Скорость обработки
  var SPEED = {
    medianFirstTouch: { hours: 8, minutes: 40, totalMinutes: 520, label: '8 ч 40 мин' },
    within15MinPct: 6,
    within3WorkHoursPct: 34,
    autoFirstPct: 65,
    targetFirstTouchMinutes: 15,
    targetResponseHours: 3
  };

  // Воронка (конверсия, % из 100 контактов)
  var FUNNEL_STAGES = [
    { id: 'dialog', label: 'Начали диалог' },
    { id: 'order', label: 'Оформили заказ и внесли деньги' },
    { id: 'paid', label: 'Полностью оплатили за 14 дней' }
  ];

  var FUNNELS = {
    warm: { id: 'warm', label: 'Тёплые контакты', short: 'Тёплые', sourceField: 'warm', pct: [64, 18, 7] },
    hot: { id: 'hot', label: 'Горячие заявки', short: 'Горячие', sourceField: 'hot', pct: [82, 61, 43] }
  };

  // Допущения для расчёта штата
  var STAFFING_INPUT = {
    usefulHoursPerDay: 48,
    usefulHoursPerShift: 7,
    daysPerWeek: 7,
    shiftsPerWeek: 6,
    baseScheduleDaysPerWeek: 5,
    outsourceHeadcount: 12,
    outsourceInShift: 9.2
  };

  // Диапазон сценария «менеджеров в смене»
  var SCENARIO = {
    min: 5,
    max: 12,
    step: 1,
    start: 9,
    base: 9.2
  };

  /* ------------------------------------------------------------------ *
   *  §4.3 Формулы и производные расчёты
   * ------------------------------------------------------------------ */

  var FORMULAS = {
    totalContacts: function (warm, hot) {
      return warm + hot;
    },

    warmPerHot: function (warm, hot) {
      return round1(warm / hot);
    },

    growthPct: function (current, base) {
      return roundInt((current / base - 1) * 100);
    },

    // b) Оплатившие за 14 дней в день = 0,07 × тёплые + 0,43 × горячие
    paidPerDay: function (warm, hot) {
      return round1(WARM_FINAL_RATE * warm + HOT_FINAL_RATE * hot);
    },

    // c) Нагрузка на менеджера в смене = всего контактов / менеджеров в смене
    loadPerManager: function (totalContacts, managers) {
      return round1(totalContacts / managers);
    },

    // f) Загрузка смены, % = 48 / (7 × M)
    shiftLoadPctRaw: function (managers) {
      return (STAFFING_INPUT.usefulHoursPerDay / (STAFFING_INPUT.usefulHoursPerShift * managers)) * 100;
    },

    shiftLoadPct: function (managers) {
      return roundInt(FORMULAS.shiftLoadPctRaw(managers));
    },

    // f) Статус: дефицит > 100 %, баланс 85-100 %, резерв < 85 %
    statusFor: function (managers) {
      var raw = FORMULAS.shiftLoadPctRaw(managers);
      if (raw > 100) return 'deficit';
      if (raw >= 85) return 'balance';
      return 'reserve';
    },

    // d) Потребность в штате
    staffing: function () {
      var needInShiftRaw = STAFFING_INPUT.usefulHoursPerDay / STAFFING_INPUT.usefulHoursPerShift;
      var base5x2Raw = (STAFFING_INPUT.usefulHoursPerDay / STAFFING_INPUT.usefulHoursPerShift) *
        (STAFFING_INPUT.daysPerWeek / STAFFING_INPUT.baseScheduleDaysPerWeek);
      var withReserveRaw = (STAFFING_INPUT.usefulHoursPerDay / STAFFING_INPUT.usefulHoursPerShift) *
        (STAFFING_INPUT.daysPerWeek / STAFFING_INPUT.shiftsPerWeek) *
        (STAFFING_INPUT.outsourceHeadcount / STAFFING_INPUT.outsourceInShift);
      return {
        needInShift: { raw: needInShiftRaw, value: ceilPeople(needInShiftRaw) },
        base5x2: { raw: base5x2Raw, value: ceilPeople(base5x2Raw) },
        withReserve: { raw: withReserveRaw, value: ceilPeople(withReserveRaw) }
      };
    }
  };

  // Периоды с производными показателями (единый объект для KPI, графика, воронки)
  var juneTotal = FORMULAS.totalContacts(PERIODS_RAW[0].warm, PERIODS_RAW[0].hot);

  var PERIODS = PERIODS_RAW.map(function (p) {
    var total = FORMULAS.totalContacts(p.warm, p.hot);
    return {
      id: p.id,
      label: p.label,
      short: p.short,
      warm: p.warm,
      hot: p.hot,
      total: total,
      warmPerHot: FORMULAS.warmPerHot(p.warm, p.hot),
      paidPerDay: FORMULAS.paidPerDay(p.warm, p.hot),
      loadAtBase: FORMULAS.loadPerManager(total, OUTSOURCE.inShift),
      growth: {
        warmPct: FORMULAS.growthPct(p.warm, PERIODS_RAW[0].warm),
        hotPct: FORMULAS.growthPct(p.hot, PERIODS_RAW[0].hot),
        totalPct: FORMULAS.growthPct(total, juneTotal)
      }
    };
  });

  function getPeriod(periodId) {
    for (var i = 0; i < PERIODS.length; i++) {
      if (PERIODS[i].id === periodId) return PERIODS[i];
    }
    return PERIODS[PERIODS.length - 1];
  }

  // Воронка: проценты + абсолютные значения в день для выбранного периода
  function funnelFor(periodId, funnelId) {
    var period = getPeriod(periodId);
    var funnel = FUNNELS[funnelId] || FUNNELS.warm;
    var baseContacts = period[funnel.sourceField];
    var stages = FUNNEL_STAGES.map(function (stage, i) {
      var pct = funnel.pct[i];
      var prevPct = i > 0 ? funnel.pct[i - 1] : null;
      return {
        id: stage.id,
        label: stage.label,
        pct: pct,
        countPerDay: round1((baseContacts * pct) / 100),
        convFromPrevPct: prevPct ? round1((pct / prevPct) * 100) : null
      };
    });
    return {
      periodId: period.id,
      periodLabel: period.label,
      funnelId: funnel.id,
      funnelLabel: funnel.label,
      baseContacts: baseContacts,
      stages: stages,
      overallConversionPct: round1((funnel.pct[funnel.pct.length - 1] / funnel.pct[0]) * 100)
    };
  }

  // Сценарий «менеджеров в смене» для выбранного периода
  function scenarioFor(periodId, managers) {
    var period = getPeriod(periodId);
    var m = Number(managers);
    var status = FORMULAS.statusFor(m);
    return {
      periodId: period.id,
      periodLabel: period.label,
      managers: m,
      contactsPerManager: FORMULAS.loadPerManager(period.total, m),
      loadPct: FORMULAS.shiftLoadPct(m),
      status: status,
      statusLabel: STATUS[status].label
    };
  }

  // e) Пиковая нагрузка (от августа)
  var august = getPeriod('august');
  var PEAK = (function () {
    var avgLaunch = FLOW.launchAvgContacts / august.warm;
    var maxLaunch = FLOW.launchMaxContacts / august.warm;
    var peakHot = FLOW.launchPeakHot / august.hot;
    var peakUsefulHoursRaw = STAFFING_INPUT.usefulHoursPerDay * peakHot;
    var peakManagersRaw = peakUsefulHoursRaw / STAFFING_INPUT.usefulHoursPerShift;
    return {
      avgLaunchMultiplier: round2(avgLaunch),
      maxLaunchMultiplier: round2(maxLaunch),
      peakHotMultiplier: round2(peakHot),
      peakUsefulHours: roundInt(peakUsefulHoursRaw),
      peakManagersInShift: roundInt(peakManagersRaw)
    };
  })();

  // Статусы сценария (цвет задаётся в CSS через data-status / класс)
  var STATUS = {
    deficit: {
      id: 'deficit',
      label: 'Дефицит',
      range: 'M ≤ 6 · загрузка > 100 %',
      hint: 'Поток не удержите: очередь и срыв сроков первого касания.'
    },
    balance: {
      id: 'balance',
      label: 'Баланс',
      range: 'M = 7-8 · загрузка 85-100 %',
      hint: 'Рабочее окно без запаса на пики и обучение.'
    },
    reserve: {
      id: 'reserve',
      label: 'Резерв',
      range: 'M ≥ 9 · загрузка < 85 %',
      hint: 'Есть запас на пики, отпуска и обучение.'
    }
  };

  var STAFFING_CALC = FORMULAS.staffing();

  /* ------------------------------------------------------------------ *
   *  §4.8 Тексты блоков и рекомендация
   * ------------------------------------------------------------------ */

  var SUMMARY_SENTENCES = [
    'Переходить на собственный отдел продаж стоит - поэтапно.',
    'Поток растёт (+91 % тёплых и +100 % горячих с июня по август), а подрядчик при штате 12 менеджеров и 9,2 в смене не обеспечивает скорость: медиана первого касания - 8 ч 40 мин, за 15 минут отвечают только 6 % обращений, в 65 % сообщений первым отвечает автоматика.',
    'Расчётная потребность - 7 менеджеров в смене, 10 при графике 5/2 и 11 с резервом - сопоставима с текущим штатом подрядчика. Поэтому старт с пилотной вечерней смены (64 % потока приходит с 18:30 до 22:30) делает скорость управляемой без резкого роста фонда оплаты труда, а пики запусков (420-690 контактов и до 86 горячих заявок в день) закрывает отдельный план.'
  ];

  var TEXTS = {
    meta: {
      brand: 'NovaSkill',
      title: 'NovaSkill - свой отдел продаж: переходить или нет',
      description: 'Интерактивный отчёт: стоит ли переводить отдел продаж с аутсорсинга на собственный - поток, скорость, воронка, нагрузка и расчёт штата.'
    },

    hero: {
      eyebrow: 'Отчёт для коммерческого директора. Июнь-август 2026',
      title: 'Свой отдел продаж: переходить или нет',
      question: 'Поток растёт, а подрядчик отвечает через 8 ч 40 мин. Стоит ли забирать отдел продаж внутрь - и с каким штатом?',
      oneLiner: 'Да, поэтапно: пилотная вечерняя смена берёт на себя 64 % потока, а штат 7 → 10 → 11 сопоставим с подрядчиком.',
      cta: 'Показать рекомендацию'
    },

    kpi: {
      title: 'Поток и нагрузка',
      subtitle: 'Выберите месяц - показатели пересчитаются',
      periodLabel: 'Период',
      cards: {
        warm: 'Тёплые контакты / день',
        hot: 'Горячие заявки / день',
        total: 'Всего контактов / день',
        paid: 'Оплаты за 14 дней / день',
        load: 'Нагрузка на менеджера (9,2 в смене)',
        growth: 'Рост к июню'
      },
      note: 'Оплаты за 14 дней = 0,07 × тёплые + 0,43 × горячие. Нагрузка = всего контактов / 9,2 менеджера в смене.'
    },

    dynamics: {
      title: 'Динамика и время потока',
      subtitle: 'Поток растёт три месяца подряд, основная часть приходит вечером',
      chartTitle: 'Контакты и горячие заявки в день',
      legend: { warm: 'Тёплые контакты', hot: 'Горячие заявки' },
      facts: [
        { value: '64 %', label: 'контактов приходят с 18:30 до 22:30' },
        { value: '7 дней', label: 'в неделю отдел обрабатывает заявки' },
        { value: '2 дня', label: 'обычно длится пиковая нагрузка запуска' },
        { value: '420', label: 'контактов в среднем за день запуска - в 2,39 раза больше, чем в августе' },
        { value: '690', label: 'контактов в максимуме - в 3,92 раза больше, чем в августе' },
        { value: '86', label: 'горячих заявок в пиковый день - в 4,78 раза больше, чем в августе' }
      ],
      peakNote: 'Пики запусков в 2,4-4,8 раза выше среднего - под них нужен отдельный план, а не постоянный штат.'
    },

    speed: {
      title: 'Скорость обработки',
      subtitle: 'Разрыв между ожиданием и фактом - главный аргумент за собственный отдел',
      metrics: [
        { value: '8 ч 40 мин', label: 'медиана первого касания' },
        { value: '6 %', label: 'получают ответ за 15 минут' },
        { value: '34 %', label: 'получают ответ за 3 рабочих часа' },
        { value: '65 %', label: 'входящих сообщений первым отвечает автоматика, человек подключается позже или не подключается' }
      ],
      compare: [
        { target: 'Ответ за 15 минут', fact: '6 %' },
        { target: 'Ответ за 3 рабочих часа', fact: '34 %' }
      ],
      insight: 'При 9,2 менеджера в смене подрядчик по мощности в статусе «резерв», но медиана первого касания - 8 ч 40 мин. Проблема не столько в численности, сколько в распределении смен (64 % потока приходится на 18:30-22:30) и в процессе обработки.'
    },

    funnel: {
      title: 'Воронка',
      subtitle: 'Переключите тип обращения - проценты и количество в день пересчитаются',
      toggleLabel: 'Тип обращения',
      note: 'Количество в день = доля × контакты выбранного периода. Конверсия - переход между соседними этапами.',
      conversionLabel: 'конверсия этапа',
      perDaySuffix: 'в день',
      overallLabel: 'сквозная конверсия'
    },

    staffing: {
      title: 'Штат и нагрузка',
      subtitle: 'Двигайте ползунок - нагрузка на менеджера, загрузка смены и статус пересчитаются',
      sliderLabel: 'Менеджеров в смене',
      metrics: {
        loadPerManager: 'Нагрузка на менеджера',
        shiftLoad: 'Загрузка смены',
        status: 'Статус'
      },
      statuses: STATUS,
      calcTitle: 'Расчёт потребности',
      calcRows: [
        { label: 'Потребность в смене', formula: '48 / 7 = 6,86 → 7', value: '7 менеджеров' },
        { label: 'Базовый штат при графике 5/2', formula: '48 / 7 × 7 / 5 = 9,6 → 10', value: '10 человек' },
        { label: 'Штат с резервом (6 смен в неделю + коэффициент 12 / 9,2)', formula: '48 / 7 × 7 / 6 × 12 / 9,2 = 10,43 → 11', value: '11 человек' }
      ],
      outsourceTitle: 'Текущая команда подрядчика',
      outsourceFacts: [
        { value: '12', label: 'менеджеров в штате' },
        { value: '9,2', label: 'менеджера в смене' },
        { value: '96', label: 'попыток звонка на менеджера в день' },
        { value: '118', label: 'сообщений на менеджера в день' },
        { value: '128 мин', label: 'телефон полностью, включая гудки, на менеджера в день' },
        { value: '6,2 ч', label: 'зафиксированная активность на менеджера в день' }
      ],
      peakTitle: 'Пиковый сценарий',
      peakText: 'Пик запуска - 690 контактов (в 3,92 раза больше, чем в августе) и 86 горячих заявок (в 4,78 раза больше). В пик горячих нужно 48 × 4,78 ≈ 229 полезных часов в день, это ≈ 33 менеджера в смене: штата с резервом (11 человек) на пик не хватит. Нужен отдельный план: автоответы и квалификация, вторая смена, временные менеджеры или аутсорс на пик.',
      formulaNote: 'Загрузка смены = 48 / (7 × M). Дефицит при M ≤ 6 (> 100 %), баланс при M = 7-8 (85-100 %), резерв при M ≥ 9 (< 85 %).'
    },

    conclusion: {
      title: 'Вывод',
      subtitle: 'Короткий ответ, этапы перехода и риски',
      summary: SUMMARY_SENTENCES,
      whyTitle: 'Почему',
      why: '64 % потока приходит с 18:30 до 22:30 - нужна вечерняя смена. Пики запусков (420-690 контактов, 86 горячих заявок) в 2,4-4,8 раза выше среднего и требуют отдельного плана: автоответы и первичная квалификация, вторая смена, временные менеджеры или аутсорс на пик.',
      stepsTitle: 'Этапы перехода',
      steps: [
        'Пилот на 1-2 месяца: собственная вечерняя смена (18:30-22:30) и перевод части потока.',
        'KPI пилота: первое касание ≤ 15 мин, ответ ≤ 3 рабочих часа, конверсия по этапам воронки, стоимость лида.',
        'По результатам - масштабирование и поэтапный отказ от аутсорса; аутсорс остаётся резервом на пики.'
      ],
      risksTitle: 'Риски и условия',
      risks: [
        'Наём и обучение менеджеров для вечерней смены.',
        'Регламенты и контроль качества обработки.',
        'Автоматизация первичной квалификации и автоответов.',
        'Покрытие пиков запусков: в пик нужно 33 менеджера в смене, а в штате с резервом - 11 человек.'
      ],
      cta: 'Показать рекомендацию',
      modalTitle: 'Рекомендация',
      modalClose: 'Закрыть рекомендацию',
      sheetSummary: SUMMARY_SENTENCES.join(' ')
    }
  };

  /* ------------------------------------------------------------------ *
   *  Экспорт
   * ------------------------------------------------------------------ */

  var NovaData = {
    // исходные данные §4.2
    periodsRaw: PERIODS_RAW,
    flow: FLOW,
    outsource: OUTSOURCE,
    speed: SPEED,
    funnelStages: FUNNEL_STAGES,
    funnels: FUNNELS,
    staffingInput: STAFFING_INPUT,
    scenarioRange: SCENARIO,
    statuses: STATUS,

    // производные §4.3
    periods: PERIODS,
    formulas: FORMULAS,
    staffing: {
      needInShift: STAFFING_CALC.needInShift,
      base5x2: STAFFING_CALC.base5x2,
      withReserve: STAFFING_CALC.withReserve,
      reserveRatio: OUTSOURCE.reserveRatio
    },
    peak: PEAK,

    // готовые выборки для интерактивов
    getPeriod: getPeriod,
    funnelFor: funnelFor,
    scenarioFor: scenarioFor,

    // тексты §4.8
    texts: TEXTS
  };

  return NovaData;
});

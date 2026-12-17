/**
 * NovaSkill - интерактивы лендинга-отчёта (Задача №1, этап 1.3).
 * Зависимость: assets/data.js (window.NovaData) - единственный источник цифр.
 * Без сборщика и внешних библиотек.
 */
(function () {
  'use strict';

  var NovaData = window.NovaData;
  if (!NovaData) return;

  var SVG_NS = 'http://www.w3.org/2000/svg';

  var state = {
    period: 'august',
    funnel: 'warm',
    managers: 9
  };

  var liveRegion = document.querySelector('[data-live-region]');

  /* ------------------------------------------------------------------ *
   *  Форматирование
   * ------------------------------------------------------------------ */

  function fmt1(value) {
    return Number(value).toFixed(1).replace('.', ',');
  }

  function fmtGrowth(value) {
    return (value > 0 ? '+' : '') + value + ' %';
  }

  function plural(n, one, few, many) {
    var mod10 = n % 10;
    var mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function announce(message) {
    if (!liveRegion) return;
    liveRegion.textContent = '';
    window.setTimeout(function () {
      liveRegion.textContent = message;
    }, 30);
  }

  /* ------------------------------------------------------------------ *
   *  Период: KPI + график + таблица
   * ------------------------------------------------------------------ */

  var periodButtons = Array.prototype.slice.call(document.querySelectorAll('[data-period-btn]'));

  function renderPeriodButtons() {
    periodButtons.forEach(function (btn) {
      var active = btn.getAttribute('data-period-btn') === state.period;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function renderKpi() {
    var period = NovaData.getPeriod(state.period);
    var setText = function (key, value) {
      var el = document.querySelector('[data-kpi="' + key + '"]');
      if (el) el.textContent = value;
    };

    setText('warm', String(period.warm));
    setText('hot', String(period.hot));
    setText('total', String(period.total));
    setText('warmPerHot', 'На 1 горячую - ' + fmt1(period.warmPerHot) + ' тёплых');
    setText('paid', fmt1(period.paidPerDay));
    setText('load', fmt1(period.loadAtBase));
    setText('growth-warm', fmtGrowth(period.growth.warmPct));
    setText('growth-hot', fmtGrowth(period.growth.hotPct));
    setText('growth-total', fmtGrowth(period.growth.totalPct));
  }

  function svgEl(name, attrs, text) {
    var el = document.createElementNS(SVG_NS, name);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        el.setAttribute(key, attrs[key]);
      });
    }
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function renderChart() {
    var svg = document.querySelector('[data-chart]');
    if (!svg) return;

    var periods = NovaData.periods;
    var selected = NovaData.getPeriod(state.period);
    var width = Math.max(260, Math.round(svg.clientWidth || 640));
    var compact = width < 460;
    var height = compact ? 300 : 360;
    var axisMax = 220; // запас над максимумом (август - 194)
    var plotLeft = compact ? 34 : 36;
    var plotRight = width - (compact ? 10 : 24);
    var plotTop = compact ? 26 : 36;
    var baseline = height - (compact ? 46 : 60);
    var plotHeight = baseline - plotTop;
    var slot = (plotRight - plotLeft) / periods.length;
    var barWidth = Math.min(compact ? 52 : 86, slot * 0.56);
    var half = barWidth / 2;
    var rx = compact ? 7 : 10;
    var totalGap = compact ? 8 : 10;
    var monthY = height - (compact ? 14 : 28);
    var platePad = compact ? 18 : 23;

    var y = function (value) {
      return Number((baseline - (value / axisMax) * plotHeight).toFixed(2));
    };

    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);

    // Очищаем SVG и собираем заново из данных
    while (svg.firstChild) svg.removeChild(svg.firstChild);

    svg.appendChild(svgEl('title', { id: 'chart-title' }, 'Контакты и горячие заявки в день, июнь-август 2026'));
    svg.appendChild(svgEl('desc', { id: 'chart-desc' },
      periods.map(function (p) {
        return p.label + ': ' + p.warm + ' тёплых и ' + p.hot + ' горячих, всего ' + p.total;
      }).join('. ') + '. Выбран ' + selected.label.toLowerCase() + '.'
    ));

    var defs = svgEl('defs');
    periods.forEach(function (p, i) {
      var cx = plotLeft + slot * (i + 0.5);
      var clip = svgEl('clipPath', { id: 'clip-' + p.id });
      clip.appendChild(svgEl('rect', {
        x: (cx - half).toFixed(2),
        y: y(p.total),
        width: barWidth.toFixed(2),
        height: (baseline + 20 - y(p.total)).toFixed(2),
        rx: rx
      }));
      defs.appendChild(clip);
    });
    svg.appendChild(defs);

    // Подсветка выбранного периода
    var selectedIndex = periods.indexOf(selected);
    var selectedCx = plotLeft + slot * (selectedIndex + 0.5);
    svg.appendChild(svgEl('rect', {
      x: (selectedCx - half - platePad).toFixed(2),
      y: compact ? 12 : 24,
      width: (barWidth + platePad * 2).toFixed(2),
      height: height - (compact ? 20 : 44),
      rx: compact ? 12 : 16,
      fill: '#e8effc'
    }));

    // Сетка
    var grid = svgEl('g', { stroke: '#dbe3ea', 'stroke-width': '1' });
    [50, 100, 150, 200].forEach(function (value) {
      grid.appendChild(svgEl('line', {
        x1: plotLeft,
        y1: y(value),
        x2: plotRight,
        y2: y(value)
      }));
    });
    svg.appendChild(grid);
    svg.appendChild(svgEl('line', {
      x1: plotLeft,
      y1: baseline,
      x2: plotRight,
      y2: baseline,
      stroke: '#aebccb',
      'stroke-width': '1.5'
    }));

    // Подписи оси Y
    var axisX = plotLeft - (compact ? 6 : 8);
    var axis = svgEl('g', { 'class': 'chart-axis', 'text-anchor': 'end' });
    axis.appendChild(svgEl('text', { x: axisX, y: baseline + 4 }, '0'));
    axis.appendChild(svgEl('text', { x: axisX, y: Math.round(y(100)) + 4 }, '100'));
    axis.appendChild(svgEl('text', { x: axisX, y: Math.round(y(200)) + 4 }, '200'));
    svg.appendChild(axis);

    // Столбцы и подписи
    periods.forEach(function (p, i) {
      var cx = plotLeft + slot * (i + 0.5);
      var isActive = p.id === state.period;
      var x = (cx - half).toFixed(2);

      var bars = svgEl('g', { 'clip-path': 'url(#clip-' + p.id + ')' });
      bars.appendChild(svgEl('rect', {
        x: x,
        y: y(p.warm),
        width: barWidth.toFixed(2),
        height: (baseline - y(p.warm)).toFixed(2),
        fill: '#2b63e8'
      }));
      bars.appendChild(svgEl('rect', {
        x: x,
        y: y(p.total),
        width: barWidth.toFixed(2),
        height: (y(p.warm) - y(p.total)).toFixed(2),
        fill: '#ff6a3d'
      }));
      svg.appendChild(bars);

      svg.appendChild(svgEl('text', {
        'class': 'chart-total',
        x: cx.toFixed(2),
        y: (y(p.total) - totalGap).toFixed(2),
        'text-anchor': 'middle'
      }, String(p.total)));

      svg.appendChild(svgEl('text', {
        'class': 'chart-inbar',
        x: cx.toFixed(2),
        y: (baseline - (compact ? 14 : 18)).toFixed(2),
        'text-anchor': 'middle'
      }, String(p.warm)));

      svg.appendChild(svgEl('text', {
        'class': 'chart-month' + (isActive ? ' chart-month--active' : ''),
        x: cx.toFixed(2),
        y: monthY,
        'text-anchor': 'middle'
      }, p.label));
    });

    // Таблица данных
    Array.prototype.forEach.call(document.querySelectorAll('[data-period-row]'), function (row) {
      var active = row.getAttribute('data-period-row') === state.period;
      row.classList.toggle('is-selected', active);
      if (active) {
        row.setAttribute('aria-current', 'true');
      } else {
        row.removeAttribute('aria-current');
      }
    });
  }

  /* ------------------------------------------------------------------ *
   *  Воронка
   * ------------------------------------------------------------------ */

  var funnelButtons = Array.prototype.slice.call(document.querySelectorAll('[data-funnel-btn]'));
  var funnelPanel = document.querySelector('[data-funnel-panel]');

  function renderFunnelButtons() {
    funnelButtons.forEach(function (btn) {
      var active = btn.getAttribute('data-funnel-btn') === state.funnel;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function renderFunnel() {
    var result = NovaData.funnelFor(state.period, state.funnel);
    var funnel = NovaData.funnels[state.funnel];
    var period = NovaData.getPeriod(state.period);

    if (funnelPanel) funnelPanel.setAttribute('data-funnel', state.funnel);

    var labelEl = document.querySelector('[data-funnel-label]');
    if (labelEl) labelEl.textContent = funnel.label + ', ' + period.label.toLowerCase();

    var baseEl = document.querySelector('[data-funnel-base]');
    if (baseEl) {
      var baseText = state.funnel === 'warm'
        ? result.baseContacts + ' ' + plural(result.baseContacts, 'контакт', 'контакта', 'контактов')
        : result.baseContacts + ' ' + plural(result.baseContacts, 'заявка', 'заявки', 'заявок');
      baseEl.textContent = baseText + ' в день';
    }

    var stages = result.stages;
    Array.prototype.forEach.call(document.querySelectorAll('[data-stage]'), function (li, i) {
      var stage = stages[i];
      if (!stage) return;

      var pctEl = li.querySelector('[data-stage-pct]');
      var barEl = li.querySelector('[data-stage-bar]');
      var countEl = li.querySelector('[data-stage-count]');
      var convEl = li.querySelector('[data-stage-conv]');

      if (pctEl) pctEl.textContent = stage.pct + ' %';
      if (barEl) barEl.style.setProperty('--pct', stage.pct + '%');
      if (countEl) countEl.textContent = fmt1(stage.countPerDay) + ' в день';

      if (convEl) {
        if (i === 0) {
          convEl.textContent = fmt1(stages[1].convFromPrevPct) + ' % переходят к заказу';
        } else if (i === 1) {
          convEl.textContent = fmt1(stages[2].convFromPrevPct) + ' % доходят до полной оплаты';
        } else {
          convEl.textContent = 'Сквозная конверсия ' + fmt1(result.overallConversionPct) + ' %';
        }
      }
    });
  }

  /* ------------------------------------------------------------------ *
   *  Штат и нагрузка
   * ------------------------------------------------------------------ */

  var slider = document.querySelector('[data-scenario-slider]');
  var scenarioValueEl = document.querySelector('[data-scenario-value]');
  var scenarioContactsEl = document.querySelector('[data-scenario-contacts]');
  var scenarioLoadEl = document.querySelector('[data-scenario-load]');
  var scenarioStatusEl = document.querySelector('[data-scenario-status]');
  var scenarioStatusBox = document.querySelector('[data-scenario-status-box]');
  var scenarioHintEl = document.querySelector('[data-scenario-hint]');
  var gaugeEl = document.querySelector('.gauge');
  var gaugeMarker = document.querySelector('[data-gauge-marker]');
  var gaugeLabel = document.querySelector('[data-gauge-label]');

  function renderStaffing() {
    var scenario = NovaData.scenarioFor(state.period, state.managers);
    var statusMeta = NovaData.statuses[scenario.status];
    var gaugeScaleMax = 150; // шкала 0-150 %, чтобы помещался M=5 (137 %)

    if (scenarioValueEl) scenarioValueEl.textContent = String(state.managers);
    if (scenarioContactsEl) scenarioContactsEl.textContent = fmt1(scenario.contactsPerManager);
    if (scenarioLoadEl) scenarioLoadEl.textContent = scenario.loadPct + ' %';
    if (scenarioStatusEl) scenarioStatusEl.textContent = statusMeta.label;
    if (scenarioHintEl) scenarioHintEl.textContent = statusMeta.hint;
    if (scenarioStatusBox) scenarioStatusBox.setAttribute('data-status', scenario.status);

    if (slider) {
      slider.value = String(state.managers);
      slider.setAttribute('aria-valuetext', state.managers + ' ' +
        plural(state.managers, 'менеджер', 'менеджера', 'менеджеров') + ' в смене');
    }

    var markerPct = Math.max(0, Math.min(100, (NovaData.formulas.shiftLoadPctRaw(state.managers) / gaugeScaleMax) * 100));
    if (gaugeMarker) gaugeMarker.style.left = markerPct.toFixed(2) + '%';
    if (gaugeLabel) gaugeLabel.textContent = scenario.loadPct + ' %';
    if (gaugeEl) {
      gaugeEl.setAttribute('aria-label',
        'Загрузка смены ' + scenario.loadPct + ' процентов при ' + state.managers + ' ' +
        plural(state.managers, 'менеджере', 'менеджерах', 'менеджерах') + ': статус ' + statusMeta.label.toLowerCase() +
        '. Шкала: резерв ниже 85 процентов, баланс 85-100 процентов, дефицит выше 100 процентов.'
      );
    }
  }

  /* ------------------------------------------------------------------ *
   *  Общий рендер и события
   * ------------------------------------------------------------------ */

  function renderAll() {
    renderPeriodButtons();
    renderKpi();
    renderChart();
    renderFunnelButtons();
    renderFunnel();
    renderStaffing();
  }

  periodButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = btn.getAttribute('data-period-btn');
      if (next === state.period) return;
      state.period = next;
      renderAll();
      var period = NovaData.getPeriod(state.period);
      announce(period.label + ': тёплые ' + period.warm + ', горячие ' + period.hot +
        ', всего ' + period.total + ', оплаты ' + fmt1(period.paidPerDay) +
        ', нагрузка ' + fmt1(period.loadAtBase) + '.');
    });
  });

  funnelButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      var next = btn.getAttribute('data-funnel-btn');
      if (next === state.funnel) return;
      state.funnel = next;
      renderAll();
      var result = NovaData.funnelFor(state.period, state.funnel);
      announce(result.funnelLabel + ', ' + result.periodLabel.toLowerCase() + ': ' +
        result.stages.map(function (s) {
          return s.label + ' ' + s.pct + ' %, ' + fmt1(s.countPerDay) + ' в день';
        }).join('; ') + '.');
    });
  });

  if (slider) {
    slider.addEventListener('input', function () {
      state.managers = Number(slider.value);
      renderStaffing();
    });
    slider.addEventListener('change', function () {
      var scenario = NovaData.scenarioFor(state.period, state.managers);
      announce(state.managers + ' ' + plural(state.managers, 'менеджер', 'менеджера', 'менеджеров') +
        ' в смене: нагрузка ' + fmt1(scenario.contactsPerManager) + ' контакта в день, загрузка ' +
        scenario.loadPct + ' %, статус ' + scenario.statusLabel.toLowerCase() + '.');
    });
  }

  /* ------------------------------------------------------------------ *
   *  Модальное окно рекомендации
   * ------------------------------------------------------------------ */

  var modal = document.querySelector('[data-modal]');
  var dialog = modal ? modal.querySelector('.modal__dialog') : null;
  var modalOpen = false;
  var lastFocused = null;

  function getFocusable() {
    if (!dialog) return [];
    return Array.prototype.filter.call(
      dialog.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      function (el) {
        return el.offsetParent !== null;
      }
    );
  }

  function openModal(trigger) {
    if (!modal || !dialog) return;
    lastFocused = trigger || document.activeElement;
    modal.hidden = false;
    modalOpen = true;
    document.body.classList.add('modal-open');
    dialog.focus();
  }

  function closeModal() {
    if (!modal || !modalOpen) return;
    modal.hidden = true;
    modalOpen = false;
    document.body.classList.remove('modal-open');
    if (lastFocused && typeof lastFocused.focus === 'function') {
      lastFocused.focus();
    }
    lastFocused = null;
  }

  if (modal && dialog) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-open-modal]'), function (btn) {
      btn.addEventListener('click', function () {
        openModal(btn);
      });
    });

    Array.prototype.forEach.call(modal.querySelectorAll('[data-close-modal]'), function (el) {
      el.addEventListener('click', closeModal);
    });

    document.addEventListener('keydown', function (event) {
      if (!modalOpen) return;

      if (event.key === 'Escape' || event.key === 'Esc') {
        event.preventDefault();
        closeModal();
        return;
      }

      if (event.key === 'Tab') {
        var items = getFocusable();
        if (!items.length) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        var first = items[0];
        var last = items[items.length - 1];
        var active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || active === dialog || !dialog.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialog.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    });

    document.addEventListener('focusin', function (event) {
      if (modalOpen && !dialog.contains(event.target)) {
        dialog.focus();
      }
    });
  }

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(function () {
      renderChart();
    }, 120);
  });

  renderAll();
})();

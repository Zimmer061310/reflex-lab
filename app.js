(() => {
  'use strict';

  /* ── Configuration ─────────────────────────────────────────────── */

  const ROUND_COUNT = 5;
  const HUMAN_AVG = 273;
  const MIN_DELAY = 1500;
  const MAX_DELAY = 4000;
  const INPUT_LOCK_MS = 280;
  const FOUL_LOCK_MS = 180;
  const MAX_HISTORY = 60;
  const CHART_LIMIT = 12;
  const HISTORY_LIMIT = 5;
  const STORAGE_KEY = 'reflex-lab:v1';

  const PHASE = Object.freeze({
    IDLE: 'idle',
    WAITING: 'waiting',
    GO: 'go',
    TOO_SOON: 'tooSoon',
    RESULT: 'result',
    SUMMARY: 'summary',
  });

  const RATINGS = [
    { below: 180, label: 'Lightning' },
    { below: 220, label: 'Quick' },
    { below: 270, label: 'Sharp' },
    { below: 330, label: 'Average' },
    { below: 420, label: 'Warming up' },
    { below: Infinity, label: 'Slow burn' },
  ];

  const TICK_STEPS = [10, 20, 25, 50, 100, 200, 250, 500, 1000];

  /* ── State ─────────────────────────────────────────────────────── */

  const state = {
    phase: PHASE.IDLE,
    session: { results: [], fouls: 0 },
    lastResult: null,
    history: [],
    soundOn: false,
    storageOk: true,
    timeoutId: null,
    rafId: null,
    goAt: null,
    phaseToken: 0,
    inputLockedUntil: 0,
    hiddenInterrupted: false,
    resumeAfterDialog: false,
    tapCandidate: null,
  };

  let audioCtx = null;
  let announceTimer = null;
  let lastChartWidth = 0;

  /* ── DOM ───────────────────────────────────────────────────────── */

  const byId = (id) => document.getElementById(id);

  const els = {
    arena: byId('arena'),
    panels: Array.from(document.querySelectorAll('[data-panel]')),
    chromeRound: byId('chrome-round'),
    pips: Array.from(document.querySelectorAll('#arena-pips i')),
    waitRound: byId('wait-round'),

    resultKicker: byId('result-kicker'),
    resultValue: byId('result-value'),
    resultRating: byId('result-rating'),
    resultPb: byId('result-pb'),
    resultCompare: byId('result-compare'),
    resultCtaLabel: byId('result-cta-label'),
    nextBtn: byId('next-btn'),

    summaryTitle: byId('summary-title'),
    summaryAvg: byId('summary-avg'),
    summaryRating: byId('summary-rating'),
    summaryCompare: byId('summary-compare'),
    summaryBest: byId('summary-best'),
    summaryConsistency: byId('summary-consistency'),
    summaryFouls: byId('summary-fouls'),
    summaryRounds: byId('summary-rounds'),
    newSessionBtn: byId('new-session-btn'),

    roundRows: Array.from(document.querySelectorAll('#round-list .round-row')),
    sessionCount: byId('session-count'),
    sessionAvg: byId('session-avg'),
    sessionBest: byId('session-best'),
    sessionFouls: byId('session-fouls'),

    bestCard: document.querySelector('.best-card'),
    allBest: byId('all-best'),
    allBestUnit: byId('all-best-unit'),
    bestCaption: byId('best-caption'),
    allAvg: byId('all-avg'),
    allSessions: byId('all-sessions'),
    allRounds: byId('all-rounds'),

    chartEmpty: byId('chart-empty'),
    chartWrap: byId('chart-wrap'),
    chart: byId('chart'),
    chartPlot: byId('chart-plot'),
    chartDesc: byId('chart-svg-desc'),
    chartChip: byId('chart-chip'),

    historyEmpty: byId('history-empty'),
    historyList: byId('history-list'),
    historyCount: byId('history-count'),
    historyFootnote: byId('history-footnote'),
    clearHistory: byId('clear-history'),

    soundToggle: byId('sound-toggle'),
    soundLabel: byId('sound-label'),

    dialog: byId('clear-dialog'),
    confirmClear: byId('confirm-clear'),

    announcer: byId('sr-announcer'),
  };

  /* ── Small utilities ───────────────────────────────────────────── */

  const sum = (values) => values.reduce((total, value) => total + value, 0);

  function mean(values) {
    return values.length ? sum(values) / values.length : 0;
  }

  function randomInt(min, max) {
    const span = max - min + 1;
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        const buffer = new Uint32Array(1);
        window.crypto.getRandomValues(buffer);
        return min + (buffer[0] % span);
      }
    } catch (error) {
      /* fall through to Math.random */
    }
    return Math.floor(Math.random() * span) + min;
  }

  function makeId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        return window.crypto.randomUUID();
      }
    } catch (error) {
      /* fall through */
    }
    return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (character) => {
      switch (character) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        default:
          return '&#39;';
      }
    });
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function fixed(value) {
    return Number(value.toFixed(2));
  }

  /* ── Stats + copy helpers ──────────────────────────────────────── */

  function allAttempts(history = state.history) {
    return history.flatMap((session) => session.results);
  }

  function summarizeResults(results) {
    const averageRaw = mean(results);
    const variance =
      results.length > 1
        ? results.reduce((total, value) => total + (value - averageRaw) ** 2, 0) / (results.length - 1)
        : 0;
    return {
      average: Math.round(averageRaw),
      best: Math.min(...results),
      worst: Math.max(...results),
      consistency: Math.round(Math.sqrt(variance)),
    };
  }

  function ratingFor(ms) {
    return RATINGS.find((rating) => ms < rating.below) || RATINGS[RATINGS.length - 1];
  }

  function comparisonText(ms) {
    const delta = Math.round(HUMAN_AVG - ms);
    if (delta > 0) return `${delta} ms faster than the ${HUMAN_AVG} ms human average.`;
    if (delta < 0) return `${Math.abs(delta)} ms slower than the ${HUMAN_AVG} ms human average.`;
    return `Right on the ${HUMAN_AVG} ms human average.`;
  }

  function summaryTitle(average) {
    if (average < 200) return 'Blazing fast.';
    if (average < 240) return 'Dialled in.';
    if (average < 280) return 'Sharp run.';
    if (average < 330) return 'Solid run.';
    if (average < 400) return 'Good hustle.';
    return 'Every rep counts.';
  }

  function consistencyLabel(spread) {
    if (spread <= 15) return 'Metronome';
    if (spread <= 30) return 'Steady';
    if (spread <= 50) return 'A little loose';
    return 'Streaky';
  }

  /* ── Dates ─────────────────────────────────────────────────────── */

  const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const monthDayFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
  const fullDateFormatter = new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  function startOfLocalDay(date) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  }

  function formatSessionDate(iso) {
    const date = new Date(iso);
    if (!Number.isFinite(date.getTime())) return '';
    const now = new Date();
    const dayDifference = Math.round((startOfLocalDay(now) - startOfLocalDay(date)) / 86400000);
    const time = timeFormatter.format(date);
    if (dayDifference === 0) return `Today, ${time}`;
    if (dayDifference === 1) return `Yesterday, ${time}`;
    const datePart = date.getFullYear() === now.getFullYear() ? monthDayFormatter.format(date) : fullDateFormatter.format(date);
    return `${datePart}, ${time}`;
  }

  /* ── Local storage ─────────────────────────────────────────────── */

  function sanitizeSessions(rawSessions) {
    if (!Array.isArray(rawSessions)) return [];
    const cleaned = [];

    for (const item of rawSessions) {
      if (!item || typeof item !== 'object' || !Array.isArray(item.results)) continue;
      const completedAtMs = Date.parse(item.completedAt);
      if (!Number.isFinite(completedAtMs)) continue;

      if (item.results.length < 1 || item.results.length > 20) continue;
      const hasOnlyValidResults = item.results.every(
        (value) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 600000
      );
      if (!hasOnlyValidResults) continue;
      const results = item.results.map((value) => Math.max(1, Math.round(value)));

      cleaned.push({
        id: typeof item.id === 'string' && item.id ? item.id : makeId(),
        completedAt: new Date(completedAtMs).toISOString(),
        completedAtMs,
        results,
        fouls:
          typeof item.fouls === 'number' && Number.isFinite(item.fouls)
            ? clamp(Math.floor(item.fouls), 0, 999)
            : 0,
      });
    }

    cleaned.sort((a, b) => a.completedAtMs - b.completedAtMs);
    return cleaned.slice(-MAX_HISTORY).map(({ completedAtMs, ...session }) => session);
  }

  function loadStored() {
    let raw = null;
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      state.storageOk = false;
      return;
    }

    state.storageOk = true;
    if (!raw) return;

    try {
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') return;
      if (typeof data.soundOn === 'boolean') state.soundOn = data.soundOn;
      state.history = sanitizeSessions(data.sessions ?? data.history);
    } catch (error) {
      /* Corrupt storage should never stop the test from working. */
    }
  }

  function saveStored() {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          version: 1,
          soundOn: state.soundOn,
          sessions: state.history,
        })
      );
      state.storageOk = true;
      return true;
    } catch (error) {
      state.storageOk = false;
      return false;
    }
  }

  /* ── Sound ─────────────────────────────────────────────────────── */

  function getAudioContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audioCtx) {
      try {
        audioCtx = new AudioContextClass();
      } catch (error) {
        return null;
      }
    }
    return audioCtx;
  }

  function playTone({ frequency = 880, duration = 0.085, volume = 0.05, type = 'triangle' } = {}) {
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const startAt = ctx.currentTime;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, startAt);
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.exponentialRampToValueAtTime(volume, startAt + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(startAt);
      oscillator.stop(startAt + duration + 0.03);
    } catch (error) {
      /* Audio is optional; never let it interfere with timing. */
    }
  }

  /* Browsers only let an AudioContext run after a user gesture. If sound was
     left on from a previous visit, wake the context on the click / key press
     that starts the first round so the GO tone is ready in time. */
  function unlockAudioIfNeeded() {
    if (!state.soundOn) return;
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function renderSoundToggle() {
    const on = state.soundOn;
    els.soundToggle.setAttribute('aria-pressed', String(on));
    els.soundLabel.textContent = on ? 'Sound on' : 'Sound off';
  }

  function toggleSound() {
    state.soundOn = !state.soundOn;
    renderSoundToggle();
    saveStored();
    renderHistory();

    if (state.soundOn) {
      const ctx = getAudioContext();
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
      playTone({ frequency: 660, duration: 0.07, volume: 0.04 });
    }

    announce(`Sound cue ${state.soundOn ? 'on' : 'off'}.`);

    /* If a round is live, hand keyboard focus back to the arena so Space
       reacts to the test instead of toggling the sound button again. */
    if (state.phase === PHASE.WAITING || state.phase === PHASE.GO || state.phase === PHASE.TOO_SOON) {
      focusArena();
    }
  }

  /* ── Accessible announcements + focus ──────────────────────────── */

  function announce(message) {
    if (!els.announcer) return;
    els.announcer.textContent = '';
    window.clearTimeout(announceTimer);
    announceTimer = window.setTimeout(() => {
      els.announcer.textContent = message;
    }, 30);
  }

  function focusArena() {
    try {
      els.arena.focus({ preventScroll: true });
    } catch (error) {
      els.arena.focus();
    }
  }

  function focusNewSessionButton() {
    try {
      els.newSessionBtn.focus({ preventScroll: true });
    } catch (error) {
      els.newSessionBtn.focus();
    }
  }

  /* On short screens the arena can sit partly below the fold. Whenever a
     round starts or ends, bring the whole test surface into view so the
     colour cue and the Next button are never missed. */
  function ensureArenaVisible() {
    const rect = els.arena.getBoundingClientRect();
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
    if (rect.top >= 0 && rect.bottom <= viewportHeight) return;

    const fits = rect.height <= viewportHeight - 24;
    const targetTop = fits
      ? window.scrollY + rect.top - Math.max(12, (viewportHeight - rect.height) / 2)
      : window.scrollY + rect.top - 12;

    try {
      window.scrollTo({ top: Math.max(0, targetTop), behavior: 'instant' });
    } catch (error) {
      window.scrollTo(0, Math.max(0, targetTop));
    }
  }

  /* ── Rendering: arena ──────────────────────────────────────────── */

  function setPhase(phase) {
    state.phase = phase;
    els.arena.dataset.phase = phase;
    for (const panel of els.panels) {
      panel.hidden = panel.dataset.panel !== phase;
    }
    renderChrome();
  }

  function renderChrome() {
    const phase = state.phase;
    const completed = state.session.results.length;
    let displayRound = null;

    if (phase === PHASE.WAITING || phase === PHASE.GO || phase === PHASE.TOO_SOON) {
      displayRound = Math.min(completed + 1, ROUND_COUNT);
    } else if (phase === PHASE.RESULT) {
      displayRound = state.lastResult ? state.lastResult.round : clamp(completed, 1, ROUND_COUNT);
    }

    if (phase === PHASE.IDLE) {
      els.chromeRound.textContent = `${ROUND_COUNT} rounds`;
    } else if (phase === PHASE.SUMMARY) {
      els.chromeRound.textContent = `${ROUND_COUNT} / ${ROUND_COUNT} complete`;
    } else {
      els.chromeRound.textContent = `Round ${displayRound} / ${ROUND_COUNT}`;
    }

    els.pips.forEach((pip, index) => {
      let done = false;
      let active = false;

      if (phase === PHASE.SUMMARY) {
        done = index < ROUND_COUNT;
      } else if (phase === PHASE.IDLE) {
        done = false;
      } else if (phase === PHASE.RESULT) {
        done = index < completed;
      } else {
        done = index < completed;
        active = index === completed;
      }

      pip.classList.toggle('is-done', done);
      pip.classList.toggle('is-active', active);
    });

    els.waitRound.textContent = String(Math.min(completed + 1, ROUND_COUNT));
  }

  function renderResultPanel() {
    const result = state.lastResult;
    if (!result) return;
    const complete = result.round >= ROUND_COUNT;

    els.resultKicker.textContent = `Round ${result.round} of ${ROUND_COUNT} \u00b7 Result`;
    els.resultValue.textContent = String(result.ms);
    els.resultRating.textContent = result.rating.label;
    els.resultPb.hidden = !result.isPb;
    els.resultCompare.textContent = comparisonText(result.ms);
    els.resultCtaLabel.textContent = complete ? 'View summary' : 'Next round';
    els.nextBtn.setAttribute('aria-label', complete ? 'View session summary' : 'Next round');
  }

  function renderSummaryPanel() {
    const results = state.session.results;
    const stats = summarizeResults(results);
    const rating = ratingFor(stats.average);
    const spreadLabel = consistencyLabel(stats.consistency);

    els.summaryTitle.textContent = summaryTitle(stats.average);
    els.summaryAvg.textContent = String(stats.average);
    els.summaryRating.textContent = rating.label;
    els.summaryCompare.textContent = comparisonText(stats.average);
    els.summaryBest.textContent = `${stats.best} ms`;
    els.summaryConsistency.textContent = `\u00b1 ${stats.consistency} ms`;
    els.summaryConsistency.title = `${spreadLabel}: lower means more consistent.`;
    els.summaryFouls.textContent = String(state.session.fouls);
    els.summaryRounds.innerHTML = results
      .map(
        (ms, index) =>
          `<span class="round-chip${ms === stats.best ? ' is-best' : ''}" role="listitem" aria-label="Round ${index + 1}: ${ms} milliseconds"><small aria-hidden="true">R${index + 1}</small>${ms}</span>`
      )
      .join('');
  }

  /* ── Rendering: sidebar ────────────────────────────────────────── */

  function renderSessionPanel() {
    const results = state.session.results;
    const completed = results.length;
    const phase = state.phase;
    const activePhases = phase === PHASE.WAITING || phase === PHASE.GO || phase === PHASE.TOO_SOON;

    els.sessionCount.textContent = `${completed} / ${ROUND_COUNT}`;

    els.roundRows.forEach((row, index) => {
      const labelEl = row.querySelector('[data-role="label"]');
      const valueEl = row.querySelector('[data-role="value"]');
      const done = index < completed;
      const isActive = activePhases && index === completed && completed < ROUND_COUNT;
      const isNext = phase === PHASE.RESULT && index === completed && completed < ROUND_COUNT;
      const isReady = phase === PHASE.IDLE && index === 0 && completed === 0;

      row.classList.toggle('is-done', done);
      row.classList.toggle('is-active', isActive);
      row.classList.toggle('is-pending', !done && !isActive);
      row.classList.toggle('is-ready', isReady);

      if (done) {
        const ms = results[index];
        labelEl.textContent = ratingFor(ms).label;
        valueEl.innerHTML = `<strong>${ms}</strong><span class="unit">ms</span>`;
      } else if (isActive) {
        labelEl.textContent = 'In progress';
        valueEl.textContent = '\u00b7\u00b7\u00b7';
      } else if (isNext) {
        labelEl.textContent = 'Up next';
        valueEl.textContent = '\u2014';
      } else if (isReady) {
        labelEl.textContent = 'Ready';
        valueEl.textContent = '\u2014';
      } else {
        labelEl.textContent = 'Pending';
        valueEl.textContent = '\u2014';
      }
    });

    if (completed > 0) {
      const stats = summarizeResults(results);
      els.sessionAvg.innerHTML = `${stats.average}<span class="unit">ms</span>`;
      els.sessionBest.innerHTML = `${stats.best}<span class="unit">ms</span>`;
    } else {
      els.sessionAvg.textContent = '\u2014';
      els.sessionBest.textContent = '\u2014';
    }

    els.sessionFouls.textContent = String(state.session.fouls);
  }

  function renderAllTime() {
    const attempts = allAttempts();
    const sessionCount = state.history.length;
    const hasAttempts = attempts.length > 0;
    const best = hasAttempts ? Math.min(...attempts) : null;
    const average = hasAttempts ? Math.round(mean(attempts)) : null;

    els.bestCard.classList.toggle('is-empty', !hasAttempts);
    els.allBest.textContent = hasAttempts ? String(best) : '\u2014';
    els.allBestUnit.hidden = !hasAttempts;
    els.bestCaption.textContent = hasAttempts
      ? `Fastest single round across ${attempts.length} timed ${attempts.length === 1 ? 'attempt' : 'attempts'}.`
      : 'Your fastest single round. Finish a session to set your first mark.';

    if (hasAttempts) {
      els.allAvg.innerHTML = `${average}<span class="unit">ms</span>`;
    } else {
      els.allAvg.textContent = '\u2014';
    }

    els.allSessions.textContent = String(sessionCount);
    els.allRounds.textContent = String(attempts.length);
  }

  /* ── Rendering: chart ──────────────────────────────────────────── */

  function smoothPath(points) {
    if (points.length < 2) return '';
    return points.reduce((path, point, index) => {
      if (index === 0) return `M ${fixed(point[0])} ${fixed(point[1])}`;
      const previous = points[index - 1];
      const dx = (point[0] - previous[0]) * 0.42;
      return `${path} C ${fixed(previous[0] + dx)} ${fixed(previous[1])}, ${fixed(point[0] - dx)} ${fixed(point[1])}, ${fixed(point[0])} ${fixed(point[1])}`;
    }, '');
  }

  function renderChart() {
    const sessions = state.history;
    const hasData = sessions.length > 0;

    els.chartEmpty.hidden = hasData;
    els.chartWrap.hidden = !hasData;
    els.chartChip.hidden = !hasData;

    if (!hasData) {
      els.chartChip.textContent = `Last ${CHART_LIMIT} sessions`;
      els.chartPlot.innerHTML = '';
      els.chartDesc.textContent = `No sessions recorded yet. Finish a five-round session to see your trend against the ${HUMAN_AVG} millisecond human average.`;
      return;
    }

    const visibleSessions = sessions.slice(-CHART_LIMIT);
    const offset = sessions.length - visibleSessions.length;
    const data = visibleSessions.map((session, index) => ({
      ...summarizeResults(session.results),
      number: offset + index + 1,
      completedAt: session.completedAt,
    }));

    els.chartChip.textContent =
      sessions.length > CHART_LIMIT
        ? `Last ${CHART_LIMIT} of ${sessions.length}`
        : `${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}`;

    /* Draw at the container's real CSS width so labels stay legible on
       phones (a fixed 720-unit viewBox would shrink text to ~5px). */
    const width = Math.max(220, Math.round(els.chartWrap.clientWidth || 720));
    const compact = width < 460;
    const height = compact ? 240 : 280;
    const pad = {
      left: compact ? 34 : 44,
      right: compact ? 12 : 16,
      top: 28,
      bottom: compact ? 32 : 36,
    };
    const plotWidth = width - pad.left - pad.right;
    const plotHeight = height - pad.top - pad.bottom;
    lastChartWidth = width;
    els.chart.setAttribute('viewBox', `0 0 ${width} ${height}`);

    const averages = data.map((entry) => entry.average);
    const values = [...averages, HUMAN_AVG];
    const minValue = Math.min(...values);
    const maxValue = Math.max(...values);

    const step = TICK_STEPS.find((candidate) => (maxValue - minValue + candidate * 0.8) / candidate <= 4.5) || 1000;
    let yMin = Math.max(0, Math.floor((minValue - step * 0.45) / step) * step);
    let yMax = Math.ceil((maxValue + step * 0.45) / step) * step;
    while ((yMax - yMin) / step < 3) {
      if (yMin >= step) {
        yMin -= step;
      } else {
        yMax += step;
      }
    }

    const yOf = (value) => pad.top + plotHeight * (1 - (value - yMin) / (yMax - yMin));
    const xOf = (index) =>
      data.length === 1 ? pad.left + plotWidth / 2 : pad.left + (plotWidth * index) / (data.length - 1);
    const baseline = pad.top + plotHeight;

    const parts = [];

    parts.push(`
      <defs>
        <linearGradient id="chart-area-grad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#c7f73c" stop-opacity="0.36"></stop>
          <stop offset="1" stop-color="#c7f73c" stop-opacity="0.015"></stop>
        </linearGradient>
      </defs>
    `);

    parts.push(`<text class="chart-axis-unit" x="${pad.left}" y="16">AVG \u00b7 MS</text>`);

    /* Horizontal grid + y-axis labels */
    for (let value = yMin; value <= yMax + 0.001; value += step) {
      const y = yOf(value);
      parts.push(
        `<line class="chart-grid-line" x1="${pad.left}" y1="${fixed(y)}" x2="${width - pad.right}" y2="${fixed(y)}"></line>`,
        `<text class="chart-axis-label" x="${pad.left - 10}" y="${fixed(y)}" text-anchor="end" dominant-baseline="middle">${value}</text>`
      );
    }

    /* Human benchmark line */
    const benchY = yOf(HUMAN_AVG);
    parts.push(
      `<line class="chart-bench-line" x1="${pad.left}" y1="${fixed(benchY)}" x2="${width - pad.right}" y2="${fixed(benchY)}"></line>`
    );

    const points = data.map((entry, index) => [xOf(index), yOf(entry.average)]);

    if (data.length === 1) {
      parts.push(
        `<line class="chart-single-guide" x1="${pad.left}" y1="${fixed(points[0][1])}" x2="${width - pad.right}" y2="${fixed(points[0][1])}"></line>`
      );
    } else {
      const linePath = smoothPath(points);
      const areaPath = `${linePath} L ${fixed(points[points.length - 1][0])} ${fixed(baseline)} L ${fixed(points[0][0])} ${fixed(baseline)} Z`;
      parts.push(
        `<path class="chart-area" d="${areaPath}"></path>`,
        `<path class="chart-line" d="${linePath}"></path>`
      );
    }

    /* X-axis labels */
    const labelIndices = new Set();
    const allLabelsLimit = compact ? 4 : 7;
    if (data.length <= allLabelsLimit) {
      data.forEach((entry, index) => labelIndices.add(index));
    } else {
      const labelCount = compact ? 3 : 5;
      for (let index = 0; index < labelCount; index += 1) {
        labelIndices.add(Math.round((index * (data.length - 1)) / (labelCount - 1)));
      }
    }

    labelIndices.forEach((index) => {
      const x = xOf(index);
      const anchor = data.length === 1 ? 'middle' : index === 0 ? 'start' : index === data.length - 1 ? 'end' : 'middle';
      parts.push(
        `<text class="chart-axis-label" x="${fixed(x)}" y="${height - 11}" text-anchor="${anchor}">#${data[index].number}</text>`
      );
    });

    /* Data points */
    data.forEach((entry, index) => {
      const [x, y] = points[index];
      const isLast = index === data.length - 1;
      const title = escapeHtml(`${formatSessionDate(entry.completedAt)} \u2014 ${entry.average} ms average`);
      if (isLast) {
        parts.push(
          `<g class="chart-point-group">`,
          `<title>${title}</title>`,
          `<circle class="chart-point-halo" cx="${fixed(x)}" cy="${fixed(y)}" r="11"></circle>`,
          `<circle class="chart-point--last" cx="${fixed(x)}" cy="${fixed(y)}" r="5.8"></circle>`,
          `</g>`
        );
      } else {
        parts.push(
          `<g class="chart-point-group">`,
          `<title>${title}</title>`,
          `<circle class="chart-point" cx="${fixed(x)}" cy="${fixed(y)}" r="4.4"></circle>`,
          `</g>`
        );
      }
    });

    /* Latest-value badge */
    const lastPoint = points[points.length - 1];
    const lastAverage = data[data.length - 1].average;
    const badgeLabel = `${lastAverage} ms`;
    const badgeWidth = Math.max(54, 25 + badgeLabel.length * 6.3);
    const badgeHeight = 22;
    const badgeX = clamp(lastPoint[0] - badgeWidth / 2, pad.left, width - pad.right - badgeWidth);

    /* If the latest session improved on the one before it, the line comes
       in from above; hang the value badge below the point so it never
       sits on top of that last segment. */
    let badgeY;
    const previousPoint = points.length > 1 ? points[points.length - 2] : null;
    const improving = previousPoint && lastPoint[1] > previousPoint[1] + 1;
    if (improving) {
      const belowY = lastPoint[1] + 12;
      if (belowY + badgeHeight <= height - 24) badgeY = belowY;
    }
    if (badgeY === undefined) {
      badgeY = lastPoint[1] - 14 - badgeHeight;
      if (badgeY < 2) badgeY = lastPoint[1] + 14;
    }
    badgeY = clamp(badgeY, 2, height - badgeHeight - 2);

    parts.push(
      `<g class="chart-badge" aria-hidden="true">`,
      `<rect class="chart-badge-bg" x="${fixed(badgeX)}" y="${fixed(badgeY)}" width="${fixed(badgeWidth)}" height="${badgeHeight}" rx="7"></rect>`,
      `<text class="chart-badge-text" x="${fixed(badgeX + badgeWidth / 2)}" y="${fixed(badgeY + 15.2)}" text-anchor="middle">${badgeLabel}</text>`,
      `</g>`
    );

    els.chartPlot.innerHTML = parts.join('');
    els.chartDesc.textContent = `Line chart of session average reaction time for the last ${data.length} ${
      data.length === 1 ? 'session' : 'sessions'
    }, from session ${data[0].number} to session ${data[data.length - 1].number}. Latest average: ${lastAverage} milliseconds. Dashed line: ${HUMAN_AVG} millisecond human average.`;
  }

  /* ── Rendering: history ────────────────────────────────────────── */

  function renderHistory() {
    const sessions = state.history;
    const count = sessions.length;

    els.clearHistory.disabled = count === 0;
    els.historyCount.textContent = `${count} saved`;

    if (count === 0) {
      els.historyEmpty.hidden = false;
      els.historyList.hidden = true;
      els.historyList.innerHTML = '';
      els.historyFootnote.textContent = state.storageOk
        ? 'Saved in this browser only'
        : 'Storage is blocked \u2014 sessions can\u2019t be saved';
      return;
    }

    els.historyEmpty.hidden = true;
    els.historyList.hidden = false;

    const startIndex = Math.max(0, count - HISTORY_LIMIT);
    const rows = [];

    for (let index = count - 1; index >= startIndex; index -= 1) {
      const session = sessions[index];
      const previous = index > 0 ? sessions[index - 1] : null;
      const stats = summarizeResults(session.results);
      const foulsText =
        session.fouls > 0
          ? `<span class="history-fouls">${session.fouls} ${session.fouls === 1 ? 'foul' : 'fouls'}</span>`
          : '';

      let deltaMarkup = '<span class="delta delta--neutral">First session</span>';
      if (previous) {
        const previousAverage = summarizeResults(previous.results).average;
        const difference = stats.average - previousAverage;
        if (difference < 0) {
          deltaMarkup = `<span class="delta delta--better">\u2212${Math.abs(difference)} ms vs prev</span>`;
        } else if (difference > 0) {
          deltaMarkup = `<span class="delta delta--slower">+${difference} ms vs prev</span>`;
        } else {
          deltaMarkup = '<span class="delta delta--neutral">\u00b10 ms vs prev</span>';
        }
      }

      const pills = session.results
        .map(
          (ms) =>
            `<span class="round-pill${ms === stats.best ? ' is-best' : ''}" role="listitem" title="${ms} ms" aria-label="${ms} milliseconds">${ms}</span>`
        )
        .join('');

      rows.push(`
        <li class="history-item">
          <div class="history-info">
            <div class="history-line">
              <span class="history-index">#${index + 1}</span>
              <span class="history-date">${escapeHtml(formatSessionDate(session.completedAt))}</span>
              ${foulsText}
            </div>
            <div class="history-rounds" role="list" aria-label="Round times in milliseconds">${pills}</div>
          </div>
          <div class="history-score">
            <span class="history-avg"><strong>${stats.average}</strong><span>ms avg</span></span>
            ${deltaMarkup}
          </div>
        </li>
      `);
    }

    els.historyList.innerHTML = rows.join('');

    if (!state.storageOk) {
      els.historyFootnote.textContent = 'Storage is blocked \u2014 history won\u2019t persist after reload';
    } else if (count > HISTORY_LIMIT) {
      els.historyFootnote.textContent = `Showing latest ${HISTORY_LIMIT} of ${count} sessions`;
    } else {
      els.historyFootnote.textContent =
        count === 1 ? '1 session saved on this device' : `${count} sessions saved on this device`;
    }
  }

  /* ── Test state machine ────────────────────────────────────────── */

  function clearPending() {
    state.phaseToken += 1;
    if (state.timeoutId !== null) {
      window.clearTimeout(state.timeoutId);
      state.timeoutId = null;
    }
    if (state.rafId !== null) {
      window.cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    state.goAt = null;
  }

  function inputAllowed() {
    return performance.now() >= state.inputLockedUntil;
  }

  function startFreshSession() {
    clearPending();
    state.session = { results: [], fouls: 0 };
    state.lastResult = null;
    state.inputLockedUntil = 0;
    unlockAudioIfNeeded();
    beginRound();
  }

  function beginRound() {
    if (state.session.results.length >= ROUND_COUNT) {
      enterSummary();
      return;
    }

    clearPending();
    state.inputLockedUntil = 0;

    const roundNumber = state.session.results.length + 1;
    setPhase(PHASE.WAITING);
    renderSessionPanel();
    ensureArenaVisible();
    focusArena();
    announce(`Round ${roundNumber} of ${ROUND_COUNT}. Wait for green.`);

    const token = state.phaseToken;
    const delay = randomInt(MIN_DELAY, MAX_DELAY);

    state.timeoutId = window.setTimeout(() => {
      state.timeoutId = null;
      if (token !== state.phaseToken || state.phase !== PHASE.WAITING) return;
      showGo(token);
    }, delay);
  }

  function showGo(token) {
    if (token !== state.phaseToken || state.phase !== PHASE.WAITING) return;

    setPhase(PHASE.GO);
    /* The GO screen is styled to be completely static (no transition,
       entrance animation, or blinking chrome). The colour flip and GO!
       appear together in one frame, and the clock starts as that frame
       is painted. */
    if (state.soundOn) {
      playTone({ frequency: 880, duration: 0.085, volume: 0.05, type: 'triangle' });
    }
    announce('Go!');

    state.goAt = null;
    state.rafId = window.requestAnimationFrame(() => {
      state.rafId = null;
      if (token !== state.phaseToken || state.phase !== PHASE.GO) return;
      state.goAt = performance.now();
    });
  }

  function registerFalseStart() {
    clearPending();
    state.session.fouls += 1;
    state.lastResult = null;
    state.inputLockedUntil = performance.now() + FOUL_LOCK_MS;
    setPhase(PHASE.TOO_SOON);
    renderSessionPanel();
    ensureArenaVisible();
    focusArena();
    announce('Too soon! You clicked before the green. That round does not count.');
  }

  function finishRound(ms) {
    clearPending();

    const roundNumber = state.session.results.length + 1;
    const previousAttempts = [...allAttempts(), ...state.session.results];
    const previousBest = previousAttempts.length ? Math.min(...previousAttempts) : null;
    const isPb = previousBest !== null && ms < previousBest;

    state.session.results.push(ms);
    state.lastResult = { ms, round: roundNumber, isPb, rating: ratingFor(ms) };
    state.inputLockedUntil = performance.now() + INPUT_LOCK_MS;

    const complete = state.session.results.length >= ROUND_COUNT;

    if (complete) {
      state.history.push({
        id: makeId(),
        completedAt: new Date().toISOString(),
        results: [...state.session.results],
        fouls: state.session.fouls,
      });
      if (state.history.length > MAX_HISTORY) {
        state.history = state.history.slice(-MAX_HISTORY);
      }
      saveStored();
    }

    renderResultPanel();
    setPhase(PHASE.RESULT);
    renderSessionPanel();
    renderAllTime();
    renderChart();
    renderHistory();
    ensureArenaVisible();
    focusArena();

    const finishMessage = complete
      ? 'Session complete. Press Space or click to see your summary.'
      : 'Press Space or click for the next round.';
    announce(`${ms} milliseconds. ${state.lastResult.rating.label}. ${finishMessage}`);
  }

  function advanceFromResult() {
    if (state.session.results.length >= ROUND_COUNT) {
      enterSummary();
    } else {
      beginRound();
    }
  }

  function enterSummary() {
    if (state.session.results.length < ROUND_COUNT) {
      beginRound();
      return;
    }

    clearPending();
    state.inputLockedUntil = 0;
    renderSummaryPanel();
    setPhase(PHASE.SUMMARY);
    renderSessionPanel();
    ensureArenaVisible();
    focusNewSessionButton();

    const stats = summarizeResults(state.session.results);
    announce(
      `Session complete. Average ${stats.average} milliseconds. Best ${stats.best} milliseconds. ${comparisonText(stats.average)}`
    );
  }

  function goIdle() {
    clearPending();
    state.session = { results: [], fouls: 0 };
    state.lastResult = null;
    state.inputLockedUntil = 0;
    setPhase(PHASE.IDLE);
    renderSessionPanel();
    ensureArenaVisible();
    focusArena();
    announce('Back at the start. Press Space or click Start test.');
  }

  function handleInput() {
    if (!inputAllowed()) return;
    const now = performance.now();

    switch (state.phase) {
      case PHASE.IDLE:
        startFreshSession();
        break;

      case PHASE.WAITING:
        registerFalseStart();
        break;

      case PHASE.GO: {
        if (state.goAt === null) {
          /* Input arrived in the tiny gap before the green was painted:
             that can only be anticipation, not a reaction. */
          registerFalseStart();
          return;
        }
        const reactionTime = Math.max(1, Math.round(now - state.goAt));
        finishRound(reactionTime);
        break;
      }

      case PHASE.TOO_SOON:
        beginRound();
        break;

      case PHASE.RESULT:
        advanceFromResult();
        break;

      case PHASE.SUMMARY:
        startFreshSession();
        break;

      default:
        break;
    }
  }

  function handleAction(action) {
    switch (action) {
      case 'start':
        if (state.phase === PHASE.IDLE) startFreshSession();
        break;
      case 'retry':
        if (state.phase === PHASE.TOO_SOON && inputAllowed()) beginRound();
        break;
      case 'next':
        if (state.phase === PHASE.RESULT && inputAllowed()) advanceFromResult();
        break;
      case 'new-session':
        if (state.phase === PHASE.SUMMARY) startFreshSession();
        break;
      case 'done':
        if (state.phase === PHASE.SUMMARY) goIdle();
        break;
      default:
        break;
    }
  }

  function resumeInterruptedRound() {
    if (document.hidden || els.dialog.open) return;
    if (!state.hiddenInterrupted && !state.resumeAfterDialog) return;

    state.hiddenInterrupted = false;
    state.resumeAfterDialog = false;

    if (state.session.results.length < ROUND_COUNT) {
      beginRound();
    } else {
      enterSummary();
    }
  }

  /* ── History dialog ────────────────────────────────────────────── */

  function clearSavedHistory() {
    state.history = [];
    saveStored();
    renderAllTime();
    renderChart();
    renderHistory();
    announce('Saved history cleared.');
  }

  function openClearDialog() {
    if (!state.history.length) return;

    if (typeof els.dialog.showModal !== 'function') {
      if (window.confirm('Delete all saved sessions? This removes your personal best, progress chart, and session log. It cannot be undone.')) {
        clearSavedHistory();
      }
      return;
    }

    /* If a round is in flight, pause it and restart that round after the
       dialog closes so a modal can never produce a bogus reaction time. */
    if (state.phase === PHASE.WAITING || state.phase === PHASE.GO) {
      clearPending();
      state.resumeAfterDialog = true;
    }

    els.dialog.showModal();
  }

  /* ── Events ────────────────────────────────────────────────────── */

  function bindEvents() {
    els.arena.addEventListener('pointerdown', (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      if (event.isPrimary === false) return;
      if (els.dialog.open) return;

      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest('button, a, input, select, textarea, summary, [role="button"], [contenteditable="true"]')) {
        return;
      }

      const isMouse = !event.pointerType || event.pointerType === 'mouse';

      /* Mouse: respond on pointerdown for the lowest latency. */
      if (isMouse) {
        event.preventDefault();
        focusArena();
        if (state.phase === PHASE.SUMMARY) return;
        handleInput();
        return;
      }

      /* Touch / pen while the clock is live: react on contact. */
      if (state.phase === PHASE.WAITING || state.phase === PHASE.GO) {
        event.preventDefault();
        focusArena();
        handleInput();
        return;
      }

      /* Touch / pen on menu-like screens: wait for pointerup and make sure
         the gesture was a tap, not the start of a scroll. */
      if (state.phase === PHASE.IDLE || state.phase === PHASE.TOO_SOON || state.phase === PHASE.RESULT) {
        state.tapCandidate = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          startedAt: performance.now(),
          phase: state.phase,
        };
      }
    });

    window.addEventListener('pointerup', (event) => {
      const candidate = state.tapCandidate;
      if (!candidate || candidate.pointerId !== event.pointerId) return;
      state.tapCandidate = null;

      if (els.dialog.open || state.phase !== candidate.phase) return;
      const distance = Math.hypot(event.clientX - candidate.x, event.clientY - candidate.y);
      const elapsed = performance.now() - candidate.startedAt;
      if (distance > 12 || elapsed > 650) return;

      focusArena();
      handleInput();
    });

    window.addEventListener('pointercancel', (event) => {
      if (state.tapCandidate && state.tapCandidate.pointerId === event.pointerId) {
        state.tapCandidate = null;
      }
    });

    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (els.dialog.open) return;

      const target = event.target instanceof Element ? event.target : null;
      if (
        target &&
        target.closest('button, a, input, select, textarea, summary, [role="button"], [contenteditable="true"]')
      ) {
        return;
      }

      event.preventDefault();

      if (state.phase === PHASE.SUMMARY) {
        startFreshSession();
        return;
      }
      handleInput();
    });

    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const actionButton = target ? target.closest('[data-action]') : null;
      if (actionButton) handleAction(actionButton.dataset.action);
    });

    els.soundToggle.addEventListener('click', toggleSound);
    els.clearHistory.addEventListener('click', openClearDialog);

    els.confirmClear.addEventListener('click', () => {
      clearSavedHistory();
      els.dialog.close('confirm');
    });

    els.dialog.addEventListener('click', (event) => {
      if (event.target !== els.dialog) return;
      const rect = els.dialog.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) els.dialog.close('cancel');
    });

    els.dialog.addEventListener('close', () => {
      if (state.resumeAfterDialog || state.hiddenInterrupted) {
        resumeInterruptedRound();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        if (state.phase === PHASE.WAITING || state.phase === PHASE.GO) {
          clearPending();
          state.hiddenInterrupted = true;
        }
      } else {
        resumeInterruptedRound();
      }
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        if (!els.chartWrap.hidden && Math.abs(els.chartWrap.clientWidth - lastChartWidth) > 2) {
          renderChart();
        }
      }, 120);
    });
  }

  /* ── Init ──────────────────────────────────────────────────────── */

  function init() {
    loadStored();
    renderSoundToggle();
    setPhase(PHASE.IDLE);
    renderSessionPanel();
    renderAllTime();
    renderChart();
    renderHistory();
    bindEvents();
  }

  init();
})();

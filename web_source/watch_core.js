/* WatchCore: Apple Health export.xml -> nightly table -> pooled next-night HRV forecast.
   Mirrors pooled_pipeline.py (nights_apple + nightly_features) so the page and Python agree.
   Runs fully in the browser; nothing is uploaded. */
(function (root) {
  const KIND = {
    HKQuantityTypeIdentifierHeartRate: 'hr',
    HKQuantityTypeIdentifierHeartRateVariabilitySDNN: 'sdnn',
    HKQuantityTypeIdentifierStepCount: 'steps',
    HKCategoryTypeIdentifierSleepAnalysis: 'sleep'
  };
  const DAY = 864e5, HOUR = 36e5;
  // "2025-12-15 16:23:32 -0600" -> ms of the local wall-clock time (offset ignored, like the Python code)
  const ts = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16), +s.slice(17, 19));
  const attr = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"')); return m ? m[1] : null; };

  function makeParser() {
    const recs = { hr: [], sdnn: [], steps: [], sleep: [] };
    let buf = '';
    const re = /<Record\b[^>]*>/g;
    function scan(text) {
      re.lastIndex = 0; let m;
      while ((m = re.exec(text))) {
        const tag = m[0];
        const type = attr(tag, 'type'); const k = KIND[type]; if (!k) continue;
        recs[k].push({ s: ts(attr(tag, 'startDate')), e: ts(attr(tag, 'endDate')), v: attr(tag, 'value'), src: attr(tag, 'sourceName') });
      }
    }
    return {
      push(chunk) { buf += chunk; const cut = buf.lastIndexOf('>'); if (cut < 0) return; scan(buf.slice(0, cut + 1)); buf = buf.slice(cut + 1); },
      end() { scan(buf); buf = ''; return recs; }
    };
  }

  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  function pct(a, q) { // numpy default (linear)
    const s = a.slice().sort((x, y) => x - y), h = (s.length - 1) * q / 100, lo = Math.floor(h), hi = Math.ceil(h);
    return s[lo] + (s[hi] - s[lo]) * (h - lo);
  }
  function lowerBound(t, x) { let lo = 0, hi = t.length; while (lo < hi) { const m = (lo + hi) >> 1; if (t[m] < x) lo = m + 1; else hi = m; } return lo; }
  function windowVals(t, v, a, b) { const i = lowerBound(t, a), j = lowerBound(t, b); return v.slice(i, j); }

  function buildNights(recs) {
    // the watch = the source that writes HRV (phones don't)
    const count = {}; (recs.sdnn.length ? recs.sdnn : recs.hr).forEach(r => count[r.src] = (count[r.src] || 0) + 1);
    const watch = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
    const W = k => recs[k].filter(r => r.src === watch);
    const hr = W('hr').sort((a, b) => a.s - b.s), sd = W('sdnn').sort((a, b) => a.s - b.s);
    const hrT = hr.map(r => r.s), hrV = hr.map(r => +r.v), sdT = sd.map(r => r.s), sdV = sd.map(r => +r.v);
    // sleep sessions: a gap of more than 2 h starts a new one; keep the longest per wake-up day
    const sl = W('sleep').filter(r => !r.v.endsWith('InBed')).sort((a, b) => a.s - b.s);
    const clusters = []; let cur = null, maxEnd = -Infinity;
    sl.forEach(r => { if (!cur || r.s > maxEnd + 2 * HOUR) { cur = []; clusters.push(cur); } cur.push(r); maxEnd = Math.max(maxEnd, r.e); });
    const night = {};
    clusters.forEach(g => {
      const a = g.filter(r => r.v.includes('Asleep')); if (!a.length) return;
      const dur = r => (r.e - r.s) / HOUR, sum = suf => g.filter(r => r.v.endsWith(suf)).reduce((x, r) => x + dur(r), 0);
      const onset = Math.min(...a.map(r => r.s)), wake = Math.max(...a.map(r => r.e)), asleep = a.reduce((x, r) => x + dur(r), 0);
      if (asleep < 2) return;
      const day = Math.floor(wake / DAY) * DAY;
      if (night[day] && night[day].asleep_h >= asleep) return;
      night[day] = { onset, wake, asleep_h: asleep, deep_frac: sum('AsleepDeep') / asleep, rem_frac: sum('AsleepREM') / asleep,
        awake_h: sum('Awake'), efficiency: asleep / Math.max((wake - onset) / HOUR, 1e-6),
        onset_h: ((((onset - (Math.floor(onset / DAY) * DAY + 18 * HOUR)) / HOUR) % 24) + 24) % 24 };
    });
    const steps = {}; W('steps').forEach(r => { const d = Math.floor(r.s / DAY) * DAY; steps[d] = (steps[d] || 0) + (+r.v); });
    const allT = []; ['hr', 'sdnn', 'steps', 'sleep'].forEach(k => W(k).forEach(r => allT.push(r.s)));
    let d0 = Infinity, d1 = -Infinity; allT.forEach(t => { if (t < d0) d0 = t; if (t > d1) d1 = t; });
    d0 = Math.floor(d0 / DAY) * DAY; d1 = Math.floor(d1 / DAY) * DAY;
    const rows = [];
    for (let d = d0; d <= d1; d += DAY) {
      const n = night[d], r = { date: d, hrv_night: null, hr_low: null, asleep_h: null, deep_frac: null, rem_frac: null, awake_h: null, efficiency: null, onset_h: null, steps: steps[d] ?? null };
      if (n) {
        Object.assign(r, { asleep_h: n.asleep_h, deep_frac: n.deep_frac, rem_frac: n.rem_frac, awake_h: n.awake_h, efficiency: n.efficiency, onset_h: n.onset_h });
        const h = windowVals(sdT, sdV, n.onset, n.wake); if (h.length) r.hrv_night = mean(h);
        const b = windowVals(hrT, hrV, n.onset, n.wake); if (b.length) r.hr_low = pct(b, 5);
      }
      rows.push(r);
    }
    return { rows, watch, counts: { hr: hr.length, hrv: sd.length, sleep: sl.length } };
  }

  // pandas: s.shift(lag).rolling(7, min_periods=3).mean()/std()
  function rollStat(x, i, lag, std) {
    const v = []; for (let j = i - lag - 6; j <= i - lag; j++) if (j >= 0 && x[j] != null && isFinite(x[j])) v.push(x[j]);
    if (v.length < 3) return null; const m = mean(v); if (!std) return m;
    return Math.sqrt(v.reduce((s, y) => s + (y - m) ** 2, 0) / (v.length - 1));
  }
  const at = (x, i) => (i >= 0 && x[i] != null) ? x[i] : null;
  const sub = (a, b) => (a == null || b == null) ? null : a - b;
  const div1 = (a, b) => (a == null || b == null) ? null : a / b - 1;

  function features(rows) {
    const col = k => rows.map(r => r[k]);
    const y = col('hrv_night'), st = col('steps'), sl = col('asleep_h'), on = col('onset_h'), lo = col('hr_low');
    return rows.map((r, i) => {
      const b = rollStat(y, i, 1), sdv = rollStat(y, i, 1, true), s1 = at(st, i - 1);
      const p = i >= 1 ? rows[i - 1] : {};
      return { date: r.date, baseline: b, sd7: sdv, cv7: (b == null || sdv == null) ? null : sdv / b,
        lag1_rel: div1(at(y, i - 1), b), lag2_rel: div1(at(y, i - 2), b), lag3_rel: div1(at(y, i - 3), b),
        log_steps: s1 == null ? null : Math.log1p(s1), steps_rel: div1(s1, rollStat(st, i, 2)),
        asleep_h: p.asleep_h ?? null, deep_frac: p.deep_frac ?? null, rem_frac: p.rem_frac ?? null, awake_h: p.awake_h ?? null,
        efficiency: p.efficiency ?? null, onset_h: p.onset_h ?? null,
        sleep_rel: sub(at(sl, i - 1), rollStat(sl, i, 2)), onset_shift: sub(at(on, i - 1), rollStat(on, i, 2)),
        hr_low_rel: sub(at(lo, i - 1), rollStat(lo, i, 2)), hr_low_prev: at(lo, i - 1), hr_base: rollStat(lo, i, 2),
        hrv_prev: at(y, i - 1), base_n: y.slice(Math.max(0, i - 7), i).filter(v => v != null).length,
        y: r.hrv_night };
    });
  }

  function predict(F, M) {
    let rel = M.intercept; const contrib = [];
    M.features.forEach((f, i) => {
      const x = (F[f] == null || !isFinite(F[f])) ? M.impute[i] : F[f];
      const c = M.coef[i] * (x - M.mean[i]) / M.scale[i]; rel += c; contrib.push([f, c]);
    });
    return F.baseline == null ? null : { pred: F.baseline * (1 + rel), rel, contrib: contrib.map(([f, c]) => [f, F.baseline * c]) };
  }

  // the demo's readiness rule (same as the Try it tab)
  function readiness(F) {
    if (F.baseline == null || F.base_n < 4 || F.hrv_prev == null) return { score: null, status: 'calibrating' };
    const cl = (x, a, b) => Math.max(a, Math.min(b, x));
    const lnz = (Math.log(F.hrv_prev) - Math.log(F.baseline)) / Math.max(1e-6, (F.sd7 || 0) / F.baseline);
    const hr_dev = (F.hr_low_prev == null || F.hr_base == null) ? 0 : F.hr_low_prev - F.hr_base;
    const sleep = F.asleep_h == null ? 7 : F.asleep_h;
    const score = Math.round(cl(75 + 10 * cl(lnz, -3, 3) - 3 * cl(hr_dev, -5, 10) - 6 * cl(7 - sleep, 0, 3), 0, 100));
    return { score, status: score >= 70 ? 'ready' : score >= 50 ? 'caution' : 'strained', lnz, hr_dev: F.hr_low_prev == null ? null : hr_dev, sleep: F.asleep_h };
  }

  function corr(a, b) {
    const p = a.map((x, i) => [x, b[i]]).filter(([x, y]) => x != null && y != null); if (p.length < 10) return null;
    const mx = mean(p.map(q => q[0])), my = mean(p.map(q => q[1]));
    let sxy = 0, sxx = 0, syy = 0; p.forEach(([x, y]) => { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; });
    return sxy / Math.sqrt(sxx * syy);
  }
  // data-quality check: real overnight HRV is usually correlated night to night and moves opposite to sleeping heart rate
  function quality(rows) {
    const y = rows.map(r => r.hrv_night), lo = rows.map(r => r.hr_low);
    return { night_to_night: corr(y.slice(1), y.slice(0, -1)), hrv_vs_lowhr: corr(y, lo), nights: y.filter(v => v != null).length };
  }

  function analyse(recs, M) {
    const N = buildNights(recs);
    const rows = N.rows.concat([{ date: N.rows.at(-1).date + DAY, hrv_night: null, hr_low: null, asleep_h: null, deep_frac: null, rem_frac: null, awake_h: null, efficiency: null, onset_h: null, steps: null }]);
    const F = features(rows);
    F.forEach(f => { const p = predict(f, M); f.pred = p ? p.pred : null; f.contrib = p ? p.contrib : null; f.ready = readiness(f); });
    return { watch: N.watch, counts: N.counts, rows, F, quality: quality(N.rows) };
  }

  const api = { makeParser, buildNights, features, predict, readiness, quality, analyse };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.WatchCore = api;
})(this);

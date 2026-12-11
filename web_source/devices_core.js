/* DeviceCore: Oura, WHOOP and zipped Apple exports -> the same nightly table WatchCore builds for Apple.
   Mirrors pooled_pipeline.py (nights_oura, nights_whoop, nightly_features) so the page and Python agree.
   Needs watch_core.js loaded first. Runs fully in the browser; nothing is uploaded. */
(function (root) {
  const WC = (typeof module !== 'undefined' && module.exports) ? require('./watch_core.js') : root.WatchCore;
  const DAY = 864e5, HOUR = 36e5;
  // first 19 chars as wall-clock time, offset ignored (pandas: pd.to_datetime(s.str[:19]))
  const wall = s => { if (s == null || s === '') return null; s = String(s);
    const t = Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13) || 0, +s.slice(14, 16) || 0, +s.slice(17, 19) || 0);
    return isNaN(t) ? null : t; };
  const dayOf = t => Math.floor(t / DAY) * DAY;
  const num = v => (v == null || v === '' || isNaN(+v)) ? null : +v;
  const onsetH = t => t == null ? null : ((((t - (dayOf(t) + 18 * HOUR)) / HOUR) % 24) + 24) % 24;
  const EMPTY = d => ({ date: d, hrv_night: null, hr_low: null, asleep_h: null, deep_frac: null, rem_frac: null, awake_h: null, efficiency: null, onset_h: null, steps: null });

  // pandas: sort_values(dur).groupby(date).tail(1)  -> keep the longest sleep per wake-up date
  function longestPerDay(items, dur) {
    const best = {};
    items.forEach(it => { const d = it.date, a = best[d];
      if (!a || (dur(it) ?? Infinity) >= (dur(a) ?? Infinity)) best[d] = it; });
    return best;
  }
  function fillRange(night, extraDays) {
    const days = Object.keys(night).map(Number).concat(extraDays || []);
    if (!days.length) return [];
    const d0 = Math.min(...days), d1 = Math.max(...days), rows = [];
    for (let d = d0; d <= d1; d += DAY) rows.push(night[d] ? night[d] : EMPTY(d));
    return rows;
  }

  /* ---------- Oura (API v2: sleep.json + optional daily_activity.json) ---------- */
  const unwrap = j => Array.isArray(j) ? j : (j && Array.isArray(j.data) ? j.data : []);
  function nightsOura(sleepJson, activityJson) {
    const s = unwrap(sleepJson).filter(r => r.type === 'long_sleep').map(r => {
      const wake = wall(r.bedtime_end), onset = wall(r.bedtime_start);
      return wake == null ? null : { r, wake, onset, date: dayOf(wake) };
    }).filter(Boolean);
    const best = longestPerDay(s, x => num(x.r.total_sleep_duration));
    const night = {};
    Object.values(best).forEach(({ r, onset, date }) => {
      const t = num(r.total_sleep_duration), div = (a, b) => (a == null || !b) ? null : a / b;
      night[date] = { date, hrv_night: num(r.average_hrv), hr_low: num(r.lowest_heart_rate), asleep_h: t == null ? null : t / 3600,
        deep_frac: div(num(r.deep_sleep_duration), t), rem_frac: div(num(r.rem_sleep_duration), t),
        awake_h: num(r.awake_time) == null ? null : num(r.awake_time) / 3600, efficiency: num(r.efficiency) == null ? null : num(r.efficiency) / 100,
        onset_h: onsetH(onset), steps: null };
    });
    const steps = {};
    unwrap(activityJson).forEach(a => { const d = wall(a.day), v = num(a.steps); if (d == null || v == null) return; steps[d] = Math.max(steps[d] ?? -Infinity, v); });
    const rows = fillRange(night, Object.keys(steps).map(Number));
    rows.forEach(r => { r.steps = steps[r.date] ?? null; });
    return rows;
  }

  /* ---------- Oura CSV exports -> API-shaped objects, so nightsOura handles them ----------
     Accepts snake_case API headers (average_hrv, bedtime_end, ...) or the older Title Case ones
     ("Average HRV", "Bedtime End", "Lowest Resting Heart Rate", ...). Durations are seconds. */
  const norm = h => String(h).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const OURA_ALIAS = { average_hrv: ['average_hrv', 'avg_hrv', 'hrv_average'], lowest_heart_rate: ['lowest_heart_rate', 'lowest_resting_heart_rate', 'lowest_hr'],
    bedtime_start: ['bedtime_start'], bedtime_end: ['bedtime_end'], total_sleep_duration: ['total_sleep_duration', 'total_sleep_time'],
    deep_sleep_duration: ['deep_sleep_duration', 'deep_sleep_time'], rem_sleep_duration: ['rem_sleep_duration', 'rem_sleep_time'],
    awake_time: ['awake_time', 'awake_duration'], efficiency: ['efficiency', 'sleep_efficiency'], type: ['type', 'sleep_type'],
    steps: ['steps', 'total_steps'], day: ['day', 'date', 'summary_date'] };
  function ouraCsvRows(text) {
    const rows = parseCSV(text); if (!rows.length) return null;
    const keys = Object.keys(rows[0]), byNorm = {}; keys.forEach(k => byNorm[norm(k)] = k);
    const pick = f => { const k = (OURA_ALIAS[f] || [f]).find(a => a in byNorm); return k ? byNorm[k] : null; };
    const col = Object.fromEntries(Object.keys(OURA_ALIAS).map(f => [f, pick(f)]));
    const sleep = col.bedtime_end && col.total_sleep_duration
      ? rows.map(r => { const o = {}; Object.entries(col).forEach(([f, k]) => { if (k) o[f] = r[k] === '' ? null : r[k]; });
          if (!col.type) o.type = 'long_sleep'; else if (/^(main|long)/i.test(o.type || '')) o.type = 'long_sleep'; return o; })
      : null;
    const activity = col.steps && col.day ? rows.map(r => ({ day: r[col.day], steps: r[col.steps] })) : null;
    return (sleep || activity) ? { sleep, activity } : null;
  }

  /* ---------- WHOOP (physiological_cycles.csv from the app's data export) ---------- */
  function parseCSV(text) {
    const first = text.slice(0, text.indexOf('\n') >>> 0 || 2000), sep = (first.split(';').length > first.split(',').length) ? ';' : ',';
    const out = []; let row = [], f = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); out.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f !== '' || row.length) { row.push(f); out.push(row); }
    const head = (out.shift() || []).map(h => h.replace(/^﻿/, '').trim());
    return out.filter(r => r.length > 1 || r[0] !== '').map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  }
  function nightsWhoop(csvText) {
    const c = parseCSV(csvText).filter(r => r['Wake onset'] && num(r['Heart rate variability (ms)']) != null).map(r => {
      const wake = wall(r['Wake onset']); return wake == null ? null : { r, wake, onset: wall(r['Sleep onset']), date: dayOf(wake) };
    }).filter(Boolean);
    const best = longestPerDay(c, x => num(x.r['Asleep duration (min)']));
    const night = {};
    Object.values(best).forEach(({ r, onset, date }) => {
      const a = num(r['Asleep duration (min)']), div = (x, y) => (x == null || !y) ? null : x / y;
      night[date] = { date, hrv_night: num(r['Heart rate variability (ms)']), hr_low: num(r['Resting heart rate (bpm)']),
        asleep_h: a == null ? null : a / 60, deep_frac: div(num(r['Deep (SWS) duration (min)']), a), rem_frac: div(num(r['REM duration (min)']), a),
        awake_h: num(r['Awake duration (min)']) == null ? null : num(r['Awake duration (min)']) / 60,
        efficiency: num(r['Sleep efficiency %']) == null ? null : num(r['Sleep efficiency %']) / 100, onset_h: onsetH(onset), steps: null };
    });
    return fillRange(night);
  }

  /* ---------- zip (incl. zip64) using the browser's own inflate ---------- */
  async function zipEntries(file) {
    const tailLen = Math.min(file.size, 65557), tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
    let eocd = -1; for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('this zip file looks damaged');
    let cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
    if (cdOff === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) {
      const loc = eocd - 20, z64 = Number(tail.getBigUint64(loc + 8, true));
      const r = new DataView(await file.slice(z64, z64 + 56).arrayBuffer());
      cdSize = Number(r.getBigUint64(40, true)); cdOff = Number(r.getBigUint64(48, true));
    }
    const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer()), dec = new TextDecoder(), out = [];
    for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50;) {
      const method = cd.getUint16(p + 10, true); let comp = cd.getUint32(p + 20, true), unc = cd.getUint32(p + 24, true);
      const nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
      let off = cd.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
      for (let q = p + 46 + nl; q < p + 46 + nl + el;) { const id = cd.getUint16(q, true), sz = cd.getUint16(q + 2, true);
        if (id === 1) { let r = q + 4; if (unc === 0xFFFFFFFF) { unc = Number(cd.getBigUint64(r, true)); r += 8; }
          if (comp === 0xFFFFFFFF) { comp = Number(cd.getBigUint64(r, true)); r += 8; } if (off === 0xFFFFFFFF) off = Number(cd.getBigUint64(r, true)); }
        q += 4 + sz; }
      out.push({ name, base: name.split('/').pop(), method, comp, unc, off });
      p += 46 + nl + el + cl;
    }
    return out;
  }
  async function entryStream(file, e, onBytes) {
    const lh = new DataView(await file.slice(e.off, e.off + 30).arrayBuffer()), start = e.off + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
    let seen = 0; const count = new TransformStream({ transform(c, ctl) { seen += c.byteLength; onBytes && onBytes(seen, e.comp); ctl.enqueue(c); } });
    const raw = file.slice(start, start + e.comp).stream().pipeThrough(count);
    return e.method === 0 ? raw : raw.pipeThrough(new DecompressionStream('deflate-raw'));
  }
  const entryText = async (file, e) => new Response(await entryStream(file, e)).text();

  // stream XML text into WatchCore's Apple parser
  async function readApple(stream, onFrac, total) {
    const p = WC.makeParser(), reader = stream.pipeThrough(new TextDecoderStream()).getReader(); let done = 0;
    for (;;) { const r = await reader.read(); if (r.done) break; p.push(r.value); if (total) { done += r.value.length; onFrac && onFrac(Math.min(1, done / total)); } }
    const recs = p.end();
    if (!recs.sdnn.length || !recs.sleep.length) throw new Error('no Apple Watch HRV or sleep records in this export');
    const N = WC.buildNights(recs);
    return { rows: N.rows, source: N.watch, counts: N.counts };
  }

  /* ---------- sort whatever was dropped into devices ---------- */
  const kindOfJson = j => { const a = unwrap(j); const r = a.find(x => x && typeof x === 'object') || {};
    if ('bedtime_end' in r && 'type' in r) return 'oura_sleep';
    if ('steps' in r && 'day' in r) return 'oura_activity';
    return null; };
  async function load(files, onProgress) {
    const prog = onProgress || (() => {}), found = { apple: null, oura_sleep: null, oura_activity: null, whoop: null }, skipped = [];
    const consider = async (name, getText, getStream, size) => {
      const n = name.toLowerCase(), base = n.split('/').pop();
      if (base === 'export.xml' || (base.endsWith('.xml') && !base.includes('cda'))) { found.apple = { name, getStream, size }; return true; }
      if (base === 'physiological_cycles.csv') { found.whoop = { name, text: await getText() }; return true; }
      if (base.endsWith('.csv') && /oura|sleep|activity|trends/.test(base)) {
        const o = ouraCsvRows(await getText());
        if (o && o.sleep) { found.oura_sleep = { name, json: o.sleep }; if (o.activity && !found.oura_activity) found.oura_activity = { name, json: o.activity, fromSleepFile: true }; return true; }
        if (o && o.activity) { found.oura_activity = { name, json: o.activity }; return true; }
      }
      if (base.endsWith('.json')) {
        const txt = await getText(); let j; try { j = JSON.parse(txt); } catch (e) { return false; }
        const k = kindOfJson(j); if (k) { found[k] = { name, json: j }; return true; }
      }
      return false;
    };
    for (const f of files) {
      const lower = f.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        const es = await zipEntries(f); let any = false;
        for (const e of es) { if (e.name.endsWith('/')) continue;
          if (await consider(e.name, () => entryText(f, e), cb => entryStream(f, e, cb), e.comp)) any = true; }
        if (!any) skipped.push(f.name);
      } else if (!(await consider(f.name, () => f.text(), cb => { let s = 0; return f.stream().pipeThrough(new TransformStream({ transform(c, ctl) { s += c.byteLength; cb && cb(s, f.size); ctl.enqueue(c); } })); }, f.size))) skipped.push(f.name);
    }
    const out = [];
    if (found.apple) {
      prog('Apple Watch', 0);
      const st = await found.apple.getStream((b, t) => prog('Apple Watch', b / t));
      const A = await readApple(st);
      out.push({ device: 'apple', label: 'Apple Watch', metric: 'SDNN', rows: A.rows, source: A.source, counts: A.counts, files: [found.apple.name] });
    }
    if (found.oura_sleep) {
      prog('Oura', .5);
      out.push({ device: 'oura', label: 'Oura ring', metric: 'RMSSD', rows: nightsOura(found.oura_sleep.json, found.oura_activity ? found.oura_activity.json : []),
        files: [found.oura_sleep.name].concat(found.oura_activity && !found.oura_activity.fromSleepFile ? [found.oura_activity.name] : []), noSteps: !found.oura_activity });
    } else if (found.oura_activity) skipped.push(found.oura_activity.name + ' (Oura needs sleep.json too)');
    if (found.whoop) { prog('WHOOP', .5); out.push({ device: 'whoop', label: 'WHOOP', metric: 'RMSSD', rows: nightsWhoop(found.whoop.text), files: [found.whoop.name] }); }
    return { devices: out, skipped };
  }

  /* ---------- nightly table -> features, forecasts, and the Today tab's rows ---------- */
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  function window7(x, i) { const v = []; for (let j = i - 7; j <= i - 1; j++) if (j >= 0 && x[j] != null && isFinite(x[j])) v.push(x[j]); return v; }
  const sdev = v => { const m = mean(v); return Math.sqrt(v.reduce((s, y) => s + (y - m) ** 2, 0) / (v.length - 1)); };
  const clip = (x, a, b) => Math.max(a, Math.min(b, x));

  // the demo's readiness rule, scoring the night ending on row i against the 7 nights before it (night i excluded)
  function readinessRow(y, lo, sl, i) {
    const w = window7(y, i), wl = window7(lo, i);
    if (y[i] == null || w.length < 4 || sl[i] == null) return { score: null, status: 'calibrating', base: w.length ? mean(w) : null, sd: w.length > 1 ? sdev(w) : null };
    const ln = w.map(Math.log), lnz = (Math.log(y[i]) - mean(ln)) / Math.max(0.02, sdev(ln));
    const hrb = wl.length >= 3 ? mean(wl) : null, hr_dev = (lo[i] == null || hrb == null) ? null : lo[i] - hrb;
    if (hr_dev == null) return { score: null, status: 'calibrating', base: mean(w), sd: sdev(w), lnz };
    const score = Math.round(clip(75 + 10 * clip(lnz, -3, 3) - 3 * clip(hr_dev, -5, 10) - 6 * clip(7 - sl[i], 0, 3), 0, 100));
    return { score, status: score >= 70 ? 'ready' : score >= 50 ? 'caution' : 'strained', lnz, hr_dev, hrb, base: mean(w), sd: sdev(w) };
  }

  function analyseNights(rows, M) {
    const ext = rows.concat([EMPTY(rows.at(-1).date + DAY)]);
    const F = WC.features(ext);
    F.forEach(f => { const p = WC.predict(f, M); f.pred = p ? p.pred : null; f.contrib = p ? p.contrib : null; });
    const y = ext.map(r => r.hrv_night), lo = ext.map(r => r.hr_low), sl = ext.map(r => r.asleep_h);
    const iso = t => new Date(t).toISOString().slice(0, 10);
    const today = [];
    rows.forEach((r, i) => {
      if (r.asleep_h == null && r.hrv_night == null) return;          // no night recorded: skip, like the study data
      const R = readinessRow(y, lo, sl, i), wl = window7(lo, i);
      today.push([iso(r.date), r.hrv_night, R.base ?? null, R.sd ?? null, r.hr_low, wl.length >= 3 ? mean(wl) : null, r.asleep_h,
        r.efficiency == null ? null : r.efficiency * 100, null, null, null, null, i > 0 ? ext[i - 1].steps : null, null,
        R.score, R.status, null, F[i].pred, null, R.lnz ?? null, R.hr_dev ?? null]);
    });
    return { F, tonight: F.at(-1), today, quality: WC.quality(rows) };
  }

  const api = { nightsOura, nightsWhoop, parseCSV, ouraCsvRows, zipEntries, load, analyseNights, readinessRow };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.DeviceCore = api;
})(this);

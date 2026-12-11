// node tests/parity.js web_source models/pooled_devices/browser_model.json OURA_DIR WHOOP_DIR REF_DIR
const fs = require('fs'), path = require('path');
const [src, modelPath, ouraDir, whoopDir, refDir] = process.argv.slice(2);
const DC = require(path.resolve(src, 'devices_core.js'));
const M = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
function compare(name, rows, refFile) {
  const A = DC.analyseNights(rows, M);
  const lines = fs.readFileSync(refFile, 'utf8').trim().split('\n'), head = lines[0].split(',');
  const R = {}; lines.slice(1).forEach(l => { const c = l.split(','); R[c[0]] = c; });
  const col = k => head.indexOf(k);
  const nightKeys = ['hrv_night', 'hr_low', 'asleep_h', 'deep_frac', 'rem_frac', 'awake_h', 'efficiency', 'onset_h', 'steps'];
  const featKeys = ['baseline', 'cv7', 'lag1_rel', 'lag2_rel', 'lag3_rel', 'log_steps', 'steps_rel', 'sleep_rel', 'onset_shift', 'hr_low_rel'];
  const worst = {}; let n = 0, missing = 0;
  const cmp = (k, a, b, d) => { if ((a == null || !isFinite(a)) !== (b == null)) { worst[k] = worst[k] || ('null mismatch ' + d + ' js=' + a + ' py=' + b); return; }
    if (a == null) return; const e = Math.abs(a - b); if (typeof worst[k] !== 'string') worst[k] = Math.max(worst[k] || 0, e); };
  rows.forEach((r, i) => {
    const d = new Date(r.date).toISOString().slice(0, 10), x = R[d]; if (!x) { missing++; return; } n++;
    const v = k => x[col(k)] === '' ? null : +x[col(k)];
    nightKeys.forEach(k => cmp(k, r[k], v(k), d));
    const f = A.F[i]; featKeys.forEach(k => cmp(k, f[k], v(k), d)); cmp('pred_ms', f.pred, v('pred_ms'), d);
  });
  const sc = A.today.filter(t => t[14] != null);
  console.log(name, JSON.stringify({ js_days: rows.length, py_days: lines.length - 1, compared: n, missing, max_abs_diff: worst,
    today_rows: A.today.length, scored: sc.length, tonight: { pred: A.tonight.pred, baseline: A.tonight.baseline }, quality: A.quality }));
}
const J = f => JSON.parse(fs.readFileSync(path.join(ouraDir, f), 'utf8'));
compare('OURA', DC.nightsOura(J('sleep.json'), J('daily_activity.json')), path.join(refDir, 'oura_ref.csv'));
compare('WHOOP', DC.nightsWhoop(fs.readFileSync(path.join(whoopDir, 'physiological_cycles.csv'), 'utf8')), path.join(refDir, 'whoop_ref.csv'));

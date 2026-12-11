// node test_core.js export.xml browser_model.json apple_reference.csv
const fs = require('fs');
const C = require('./watch_core.js');
const [xmlPath, modelPath, refPath] = process.argv.slice(2);
const M = JSON.parse(fs.readFileSync(modelPath, 'utf8'));
const p = C.makeParser();
const fd = fs.openSync(xmlPath, 'r'); const buf = Buffer.alloc(1 << 20); let n, carry = Buffer.alloc(0);
const dec = new (require('util').TextDecoder)('utf-8');
while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) p.push(dec.decode(buf.subarray(0, n), { stream: true })); // 1 MB chunks, tags split across chunks
const out = C.analyse(p.end(), M);
const ref = fs.readFileSync(refPath, 'utf8').trim().split('\n'); const head = ref[0].split(',');
const R = {}; ref.slice(1).forEach(l => { const c = l.split(','); R[c[0].slice(0, 10)] = c; });
const col = k => head.lastIndexOf(k); // feature columns come after the night columns
const keys = ['baseline', 'lag1_rel', 'cv7', 'log_steps', 'steps_rel', 'sleep_rel', 'onset_shift', 'hr_low_rel', 'pred_ms'];
let worst = {}, compared = 0, mism = 0;
out.F.forEach(f => {
  const d = new Date(f.date).toISOString().slice(0, 10), r = R[d]; if (!r) { mism++; return; }
  const vals = { ...f, pred_ms: f.pred };
  keys.forEach(k => { const a = vals[k], b = r[col(k)] === '' ? null : +r[col(k)];
    if ((a == null) !== (b == null)) { worst[k] = 'null mismatch on ' + d; return; }
    if (a == null) return; const e = Math.abs(a - b); if (!(k in worst) || (typeof worst[k] === 'number' && e > worst[k])) worst[k] = e; });
  compared++;
});
const ny = col('hrv_night'); let nightErr = 0; out.rows.forEach(r => { const x = R[new Date(r.date).toISOString().slice(0, 10)]; if (x && r.hrv_night != null) nightErr = Math.max(nightErr, Math.abs(r.hrv_night - +x[ny])); });
console.log(JSON.stringify({ watch: out.watch, counts: out.counts, rows: out.rows.length, compared, dates_missing_in_ref: mism, max_abs_diff: worst, hrv_night_max_diff: nightErr, quality: out.quality,
  tonight: (({ date, baseline, pred, ready }) => ({ date: new Date(date).toISOString().slice(0, 10), baseline, pred, ready }))(out.F.at(-1)) }, null, 1));

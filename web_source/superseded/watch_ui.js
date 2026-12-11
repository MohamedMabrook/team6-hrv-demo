
/* ---------- YOUR WATCH (pooled Apple / Oura / WHOOP model, runs in the page) ---------- */
const heroW = makeHero($('#heroW'), 'w');
const WNAMES = {lag1_rel:"Last night's HRV", lag2_rel:'HRV 2 nights ago', lag3_rel:'HRV 3 nights ago', cv7:'How much HRV swings', log_steps:'Steps today', steps_rel:'Steps vs usual',
  asleep_h:'Sleep last night', sleep_rel:'Sleep vs usual', deep_frac:'Deep sleep share', rem_frac:'REM share', awake_h:'Time awake', efficiency:'Sleep efficiency',
  onset_h:'Bedtime', onset_shift:'Bedtime vs usual', hr_low_rel:'Lowest heart rate vs usual'};
const dstr = ms => new Date(ms).toISOString().slice(0,10);
let W = null, wSel = null;
async function readWatch(file){
  const st=$('#wStatus'), bar=$('#wBar'), fill=bar.querySelector('i');
  if(!/\.xml$/i.test(file.name)){ st.textContent = 'That looks like '+file.name+'. Please unzip the export first and choose export.xml.'; return; }
  bar.style.display='block'; st.textContent='Reading '+file.name+'…';
  const p = WatchCore.makeParser(), reader = file.stream().pipeThrough(new TextDecoderStream()).getReader();
  let done=0;
  for(;;){ const r = await reader.read(); if(r.done) break; p.push(r.value); done += r.value.length; fill.style.width = Math.min(100, done/file.size*100)+'%'; }
  const recs = p.end();
  if(!recs.sdnn.length || !recs.sleep.length){ st.textContent = 'No Apple Watch HRV or sleep records found in this file.'; return; }
  W = WatchCore.analyse(recs, WATCH_MODEL); wSel = W.F.length-1;
  bar.style.display='none';
  st.textContent = `Read ${fmt(W.counts.hrv)} HRV readings, ${fmt(W.counts.hr)} heart-rate readings and ${fmt(W.quality.nights)} nights with overnight HRV.`;
  $('#wOut').style.display='block'; renderWatch(true);
}
$('#wFile').onchange = e => e.target.files[0] && readWatch(e.target.files[0]);
const wd=$('#wDrop');
['dragover','dragenter'].forEach(t=>wd.addEventListener(t,e=>{e.preventDefault(); wd.classList.add('over');}));
['dragleave','drop'].forEach(t=>wd.addEventListener(t,e=>{e.preventDefault(); wd.classList.remove('over');}));
wd.addEventListener('drop', e => e.dataTransfer.files[0] && readWatch(e.dataTransfer.files[0]));

function renderWatch(full){
  if(!W) return;
  const f = W.F[wSel], R = f.ready, isNext = wSel===W.F.length-1;
  const morning = dstr(f.date);
  const noHrv = R.status==='calibrating' && f.baseline!=null && f.base_n>=4 && f.hrv_prev==null;
  setHero(heroW, {score:R.score, status:R.status, msg: noHrv ? 'No overnight HRV was recorded for this night, so there is no readiness score for this morning.' : plainMsg({status:R.status, lnz:R.lnz, hr_dev:R.hr_dev, sleep:R.sleep}),
    chips:[[fmt(f.hrv_prev),'ms','HRV',css(hrvSt(R.lnz??null).c),0],[R.sleep==null?'—':fmt(R.sleep,1),'h','Sleep',css(slSt(R.sleep??null).c),0],[fmt(f.hr_low_prev),'bpm','Resting HR',css(hrSt(R.hr_dev??null).c),0]]}, full?1100:450);
  if(noHrv) heroW.hl.innerHTML = 'No data for <em>this night</em>';
  heroW.hx.innerHTML = `<span class="sub" style="margin:0">Based on the night ending ${WD(dstr(f.date-864e5))}, ${dLabel(dstr(f.date-864e5),true)}</span>`;
  if(f.pred==null){ $('#wPred').innerHTML='—'; $('#wPredMsg').textContent='Still learning: the forecast needs at least 3 of the last 7 nights.'; $('#wContrib').innerHTML=''; }
  else {
    const ch = f.pred - f.baseline;
    $('#wPred').innerHTML = `${fmt(f.pred)}<small>ms</small>`;
    $('#wPredMsg').textContent = `${isNext?"Tonight's":'Forecast for the night ending '+dLabel(morning)+':'} ${Math.abs(ch)<2?'about the same as':ch>0?fmt(ch)+' ms above':fmt(-ch)+' ms below'} your 7-night average of ${fmt(f.baseline)} ms.` +
      (f.y!=null ? ` Actual: ${fmt(f.y)} ms.` : '') + ' In testing it was no more accurate than the 7-night average itself (see Science).';
    const top = f.contrib.slice().sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,5), mx = Math.max(1,...top.map(c=>Math.abs(c[1])));
    $('#wContrib').innerHTML = '<div class="hb">'+top.map(([k,c])=>`<div class="r"><span>${WNAMES[k]}</span><b style="color:${c>=0?'var(--green)':'var(--rose)'}">${c>=0?'+':''}${fmt(c,1)} ms</b><i style="width:${Math.abs(c)/mx*100}%;background:${c>=0?'var(--green)':'var(--rose)'};animation:none"></i></div>`).join('')+'</div>';
  }
  const rows = W.F.map(x=>[dstr(x.date), x.y, x.baseline, x.sd7, x.pred]).slice(-90);
  const off = W.F.length - rows.length;
  chart($('#wChart'), {title:'Overnight HRV', sub:'Last 90 nights · band = 7-night average ± 1 SD · tap a night', rows, x:r=>toMs(r[0]), sel:wSel-off,
    band:{lo:r=>r[2]==null||r[3]==null?null:r[2]-r[3], hi:r=>r[2]==null||r[3]==null?null:r[2]+r[3]},
    series:[{get:r=>r[4], color:css('--amber'), width:1.6, dash:true},{get:r=>r[1], color:css('--blue')}],
    legend:`<span><i style="background:var(--blue)"></i>Your HRV</span><span><i style="background:var(--amber)"></i>Forecast</span>`,
    tipRows:r=>[['HRV',r[1]==null?'—':fmt(r[1])+' ms'],['7-night average',fmt(r[2])+' ms'],['Forecast',r[4]==null?'—':fmt(r[4])+' ms']],
    onPick:i=>{ wSel=i+off; renderWatch(); }});
  const q=W.quality, ok1=q.night_to_night!=null&&q.night_to_night>0.2, ok2=q.hrv_vs_lowhr!=null&&q.hrv_vs_lowhr<-0.2;
  $('#wQual').innerHTML = `<div><b style="color:var(${ok1?'--green':'--amber'})">${q.night_to_night==null?'—':fmt(q.night_to_night,2)}</b><small>Night-to-night HRV correlation (the Oura person: 0.56)</small></div>
    <div><b style="color:var(${ok2?'--green':'--amber'})">${q.hrv_vs_lowhr==null?'—':fmt(q.hrv_vs_lowhr,2)}</b><small>HRV vs lowest heart rate (the Oura person: −0.73)</small></div>
    <div><b>${fmt(q.nights)}</b><small>Nights with overnight HRV · watch: ${esc(W.watch)}</small></div>`;
}

/* ---------- Science: pooled results ---------- */
function renderWatchSci(){
  $('#wsN').textContent = fmt(WATCH_SCI.n_test);
  $('#wsUnseen').innerHTML = resTable(WATCH_SCI.unseen); $('#wsWithin').innerHTML = resTable(WATCH_SCI.within);
  $('#wsPeople').innerHTML = `<table><thead><tr><th>Person</th><th>HRV</th><th class="n">Nights</th><th class="n">Test nights</th><th class="n">Night-to-night r</th><th class="n">HRV vs low HR r</th><th class="n">7-night avg MAE</th></tr></thead><tbody>${
    WATCH_SCI.people.map(p=>`<tr><td>${esc(p.person)}</td><td>${esc(p.hrv_metric)}</td><td class="n">${fmt(p.nights)}</td><td class="n">${fmt(p.test_nights)}</td><td class="n">${fmt(p.night_to_night_r,2)}</td><td class="n">${fmt(p.hrv_vs_lowHR_r,2)}</td><td class="n">${fmt(p.base_MAE,2)}</td></tr>`).join('')}</tbody></table>`;
  const A=WATCH_SCI.apple_after;
  $('#wsAppleInfo').textContent = `${A.n} test days (${A.split.test[0]} to ${A.split.test[1]}) · target: mean SDNN after waking · trained on the earlier days of the same watch. Inputs: H = HRV history, A = activity, S = sleep, N = overnight HRV.`;
  $('#wsApple').innerHTML = resTable(A.results);
}

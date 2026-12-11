/* ---------- YOUR WATCH: uploads from Apple Watch, Oura or WHOOP feed the Today view ---------- */
const UP = {};
const YNAMES = {lag1_rel:"Last night's HRV", lag2_rel:'HRV 2 nights ago', lag3_rel:'HRV 3 nights ago', cv7:'How much HRV swings', log_steps:'Steps today', steps_rel:'Steps vs usual',
  asleep_h:'Sleep last night', sleep_rel:'Sleep vs usual', deep_frac:'Deep sleep share', rem_frac:'REM share', awake_h:'Time awake', efficiency:'Sleep efficiency',
  onset_h:'Bedtime', onset_shift:'Bedtime vs usual', hr_low_rel:'Lowest heart rate vs usual'};
const POOLED_MAE = (WATCH_SCI.unseen.find(r => r.model === 'Ridge: history + steps + sleep') || {}).MAE;
function isUp(k){ return String(k).startsWith('up:'); }
function rowsOf(k){ return isUp(k) ? UP[k].today : D.participants[k]; }
function fcNote(){ return isUp(state.p)
  ? `This forecast comes from the model trained on Apple Watch, Oura and WHOOP nights. On people it had never seen, it was typically off by about ${fmt(POOLED_MAE,0)} ms, no better than the 7-night average.`
  : `Our model guesses each night's HRV a day ahead. On people it had never seen, it was typically off by about ${Math.round(D.modelA.results.find(x=>x.model==='Ridge: physiology').MAE)} ms.`; }
function fillPeople(){
  const ups = Object.keys(UP);
  $('#pSel').innerHTML = (ups.length ? `<optgroup label="Your data">${ups.map(k=>`<option value="${esc(k)}">You · ${esc(UP[k].label)} · ${UP[k].today.length} nights</option>`).join('')}</optgroup>` : '') +
    `<optgroup label="Study participants (Oura)">${people.map(p=>`<option value="${esc(p)}">${esc(p.replace('par_','Participant '))} · ${D.participants[p].length} nights</option>`).join('')}</optgroup>`;
  $('#pSel').value = state.p;
}
function yStatusText(){
  if(isUp(state.p)){ const u=UP[state.p];
    return `Showing your ${esc(u.label)} data: ${fmt(u.today.length)} nights, ${fmt(u.quality.nights)} with HRV (${u.metric}${u.metric==='SDNN'?', the Apple Watch measure':''}). ${u.note||''}`; }
  return `Showing ${esc(state.p.replace('par_','study participant '))} (Oura ring). Drop your own export above to see yours.`;
}
function renderYou(){
  $('#yStatus').innerHTML = yStatusText();
  const rr = rowsInRange(); wiSync(rr[state.sel]);
  const up = isUp(state.p); $('#yFc').hidden = !up; $('#yQ').hidden = !up;
  if(!up) return;
  const u = UP[state.p], t = u.A.tonight, last = u.today.at(-1)[0];
  if(t.pred==null){ $('#yPred').innerHTML='—'; $('#yPredMsg').textContent='Still learning: the forecast needs at least 3 of the last 7 nights with HRV.'; $('#yContrib').innerHTML=''; }
  else {
    const ch=t.pred-t.baseline;
    $('#yPred').innerHTML=`${fmt(t.pred)}<small>ms</small>`;
    $('#yPredMsg').textContent=`For the night after ${WD(last)}, ${dLabel(last,true)}: ${Math.abs(ch)<2?'about the same as':ch>0?fmt(ch)+' ms above':fmt(-ch)+' ms below'} your 7-night average of ${fmt(t.baseline)} ms. In testing on people it had never seen, it was no more accurate than the 7-night average itself (see Q&A).`;
    const top=t.contrib.slice().sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,5), mx=Math.max(1,...top.map(c=>Math.abs(c[1])));
    $('#yContrib').innerHTML='<div class="hb">'+top.map(([k,c])=>`<div class="r"><span>${YNAMES[k]}</span><b style="color:${c>=0?'var(--green)':'var(--rose)'}">${c>=0?'+':''}${fmt(c,1)} ms</b><i style="width:${Math.abs(c)/mx*100}%;background:${c>=0?'var(--green)':'var(--rose)'}"></i></div>`).join('')+'</div>';
  }
  if(t.pred!=null && fiBase!==t) fiSync(t);
  const q=u.quality, ok1=q.night_to_night!=null&&q.night_to_night>0.2, ok2=q.hrv_vs_lowhr!=null&&q.hrv_vs_lowhr<-0.2;
  $('#yQual').innerHTML=`<div><b style="color:var(${ok1?'--green':'--amber'})">${q.night_to_night==null?'—':fmt(q.night_to_night,2)}</b><small>Night-to-night HRV correlation (the Oura person: 0.56)</small></div>
    <div><b style="color:var(${ok2?'--green':'--amber'})">${q.hrv_vs_lowhr==null?'—':fmt(q.hrv_vs_lowhr,2)}</b><small>HRV vs lowest heart rate (the Oura person: −0.73)</small></div>
    <div><b>${fmt(q.nights)}</b><small>Nights with overnight HRV${u.source?' · source: '+esc(u.source):''}</small></div>`;
}
async function readFiles(files){
  files=[...files]; if(!files.length) return;
  const st=$('#yStatus'), bar=$('#yBar'), fill=bar.querySelector('i');
  bar.style.display='block'; fill.style.width='0%'; st.textContent=`Reading ${files.map(f=>f.name).join(', ')}…`;
  try{
    const res = await DeviceCore.load(files, (dev,frac)=>{ fill.style.width=(frac*100).toFixed(1)+'%'; st.textContent=`Reading ${dev} data… ${Math.round(frac*100)}%`; });
    if(!res.devices.length) throw new Error(`didn't recognise ${res.skipped.join(', ')||'these files'}. Use the Apple Health export.zip, Oura sleep.json, or WHOOP's export zip or physiological_cycles.csv.`);
    let first=null; const added=[];
    res.devices.forEach(d=>{
      if(!d.rows.length) return;
      const A = DeviceCore.analyseNights(d.rows, WATCH_MODEL);
      if(!A.today.length) return;
      const key='up:'+d.device;
      UP[key]={label:d.label, metric:d.metric, source:d.source, A, today:A.today, quality:A.quality, note:d.noSteps?'No daily_activity.json, so steps are left out.':''};
      added.push(`${d.label} (${A.today.length} nights)`); if(!first) first=key;
    });
    if(!first) throw new Error('found the files, but no nights with sleep or HRV in them.');
    state.p=first; state.sel=null; state.range='30';
    document.querySelectorAll('#rangeSeg button').forEach(x=>x.setAttribute('aria-pressed', x.dataset.r==='30'));
    computeDom(); fillPeople(); stopPlay(); renderToday(true);
    bar.style.display='none'; yd.classList.add('compact'); yd.querySelector('b').textContent='Drop another export to add or replace a device';
    st.innerHTML = `Loaded ${added.join(' and ')}.${res.skipped.length?' Skipped: '+esc(res.skipped.join(', '))+'.':''} ` + yStatusText();
  } catch(e){ bar.style.display='none'; st.innerHTML=`<span class="err">Couldn't read that: ${esc(e.message)}</span>`; console.error(e); }
}
$('#yFile').onchange = e => { readFiles(e.target.files); e.target.value=''; };
const yd=$('#yDrop');
['dragover','dragenter'].forEach(t=>yd.addEventListener(t,e=>{e.preventDefault(); yd.classList.add('over');}));
['dragleave','drop'].forEach(t=>yd.addEventListener(t,e=>{e.preventDefault(); yd.classList.remove('over');}));
yd.addEventListener('drop', e => readFiles(e.dataTransfer.files));

/* ---------- Q&A: pooled cross-device results ---------- */
function renderWatchSci(){
  $('#wsN').textContent = fmt(WATCH_SCI.n_test);
  $('#wsUnseen').innerHTML = resTable(WATCH_SCI.unseen); $('#wsWithin').innerHTML = resTable(WATCH_SCI.within);
  $('#wsPeople').innerHTML = `<table><thead><tr><th>Person</th><th>HRV</th><th class="n">Nights</th><th class="n">Test nights</th><th class="n">Night-to-night r</th><th class="n">HRV vs low HR r</th><th class="n">7-night avg MAE</th></tr></thead><tbody>${
    WATCH_SCI.people.map(p=>`<tr><td>${esc(p.person)}</td><td>${esc(p.hrv_metric)}</td><td class="n">${fmt(p.nights)}</td><td class="n">${fmt(p.test_nights)}</td><td class="n">${fmt(p.night_to_night_r,2)}</td><td class="n">${fmt(p.hrv_vs_lowHR_r,2)}</td><td class="n">${fmt(p.base_MAE,2)}</td></tr>`).join('')}</tbody></table>`;
  const A=WATCH_SCI.apple_after;
  $('#wsAppleInfo').textContent = `${A.n} test days (${A.split.test[0]} to ${A.split.test[1]}) · target: mean SDNN after waking · trained on the earlier days of the same watch. Inputs: H = HRV history, A = activity, S = sleep, N = overnight HRV.`;
  $('#wsApple').innerHTML = resTable(A.results);
}
fillPeople(); renderYou();

/* ---------- What if this morning (readiness) ---------- */
var wiRow = null;
function wiEl(k){ return $('#wi_'+k); }
function fillP(e){ e.style.setProperty('--p', ((e.value-e.min)/(e.max-e.min)*100)+'%'); }
function clipN(x,a,b){ return Math.max(a, Math.min(b, x)); }
function rawRule(lnz, hr_dev, sleep){ return 75 + 10*clipN(lnz,-3,3) - 3*clipN(hr_dev,-5,10) - 6*clipN(7-sleep,0,3); }
function scoreRule(lnz, hr_dev, sleep, anchor){
  /* anchor = [actual score, raw rule on actual inputs]: shift so untouched sliders give exactly the stored score */
  const raw = rawRule(lnz, hr_dev, sleep), s = Math.round(clipN(anchor ? anchor[0] + raw - anchor[1] : raw, 0, 100));
  return {score:s, status: s>=70?'ready':s>=50?'caution':'strained'};
}
function wiSync(r){
  wiRow = r;
  const ok = r && r[C.score]!=null && r[C.rmssd]!=null && r[C.base7] && r[C.sd7] && r[C.hr_low]!=null && r[C.sleep_h]!=null && r[C.lnz]!=null && r[C.hr_dev]!=null;
  ['hrv','hr','sl'].forEach(k => wiEl(k).disabled = !ok); $('#wiReset').disabled = !ok;
  if(!ok){ ['hrv','hr','sl'].forEach(k=>$('#wo_'+k).textContent='—'); $('#wiScore').textContent='—'; $('#wiSt').textContent='';
    $('#wiDelta').textContent='Still learning this person on this night. Pick a later night to play with it.'; return; }
  const b = r[C.base7];
  Object.assign(wiEl('hrv'), {min: Math.max(5, Math.round(b*0.4)), max: Math.round(Math.max(b*1.8, r[C.rmssd]*1.2))}); wiEl('hrv').value = r[C.rmssd];
  Object.assign(wiEl('hr'), {min: Math.round(r[C.hr_low]-10), max: Math.round(r[C.hr_low]+15)}); wiEl('hr').value = r[C.hr_low];
  wiEl('sl').value = r[C.sleep_h];
  $('#wi_hrv_n').textContent = `last night · your usual ${fmt(b-r[C.sd7])}–${fmt(b+r[C.sd7])} ms`;
  $('#wi_hr_n').textContent = `lowest overnight · your usual about ${fmt(r[C.hr_low]-r[C.hr_dev])} bpm`;
  wiCalc(false);
}
function wiCalc(live){
  const r = wiRow; if(!r || wiEl('hrv').disabled) return;
  const hrv=+wiEl('hrv').value, hr=+wiEl('hr').value, sl=+wiEl('sl').value;
  ['hrv','hr','sl'].forEach(k=>fillP(wiEl(k)));
  $('#wo_hrv').innerHTML=`${fmt(hrv)}<small>ms</small>`; $('#wo_hr').innerHTML=`${fmt(hr)}<small>bpm</small>`; $('#wo_sl').innerHTML=`${fmt(sl,1)}<small>h</small>`;
  const lnz = r[C.lnz] + (Math.log(hrv) - Math.log(r[C.rmssd])) / Math.max(0.02, r[C.sd7]/r[C.base7]);
  const hd = r[C.hr_dev] + (hr - r[C.hr_low]);
  const R = scoreRule(lnz, hd, sl, [r[C.score], rawRule(r[C.lnz], r[C.hr_dev], r[C.sleep_h])]), d = R.score - r[C.score];
  $('#wiScore').textContent = R.score; $('#wiSt').innerHTML = `<span style="color:var(${ST[R.status].c})">${ST[R.status].w.toUpperCase()}</span>`;
  $('#wiDelta').textContent = d===0 ? `Same as what happened (${r[C.score]})` : `${d>0?'+':''}${d} vs what happened (${r[C.score]})`;
  if(live){
    const hS=hrvSt(lnz), rS=hrSt(hd), sS=slSt(sl);
    setHero(heroT, {score:R.score, status:R.status, msg: plainMsg({status:R.status, lnz, hr_dev:hd, sleep:sl}),
      chips:[[fmt(hrv),'ms','HRV',css(hS.c),hrv/(r[C.base7]*1.5)],[fmt(sl,1),'h','Sleep',css(sS.c),sl/9],[fmt(hr),'bpm','Resting HR',css(rS.c),r[C.hr_base7]?Math.min(1,r[C.hr_base7]/hr):.5]]}, 250);
  }
}
['hrv','hr','sl'].forEach(k => wiEl(k).addEventListener('input', () => { stopPlay(); wiCalc(true); }));
$('#wiReset').onclick = () => renderToday();

/* ---------- What if tonight (pooled forecast model, uploads only) ---------- */
var fiBase = null;
function clock(h){ const t = (18 + h) % 24, hh = Math.floor(t), mm = Math.round((t-hh)*60); return `${((hh+11)%12)+1}:${String(mm).padStart(2,'0')} ${hh<12?'am':'pm'}`; }
function fiSync(F){
  fiBase = F;
  const imp = f => WATCH_MODEL.impute[WATCH_MODEL.features.indexOf(f)];
  const v = f => F[f]==null ? imp(f) : F[f];
  $('#fi_sl').value = v('asleep_h'); $('#fi_bt').value = v('onset_h');
  $('#fi_st').value = Math.round(Math.expm1(v('log_steps'))); $('#fi_hr').value = v('hr_low_rel');
  $('#fi_st').closest('.sl').querySelector('small').textContent = F.log_steps==null ? 'today · not recorded, starts at the typical value' : 'today';
  fiCalc();
}
function fiCalc(){
  const F = fiBase; if(!F || F.baseline==null) return;
  ['sl','bt','st','hr'].forEach(k=>fillP($('#fi_'+k)));
  const imp = f => WATCH_MODEL.impute[WATCH_MODEL.features.indexOf(f)], v = f => F[f]==null ? imp(f) : F[f];
  const sl=+$('#fi_sl').value, bt=+$('#fi_bt').value, st=+$('#fi_st').value, hr=+$('#fi_hr').value;
  $('#fo_sl').innerHTML=`${fmt(sl,1)}<small>h</small>`; $('#fo_bt').textContent=clock(bt); $('#fo_st').textContent=fmt(st); $('#fo_hr').innerHTML=`${hr>0?'+':''}${fmt(hr,1)}<small>bpm</small>`;
  const G = {...F};
  G.asleep_h = sl; if(F.sleep_rel!=null) G.sleep_rel = F.sleep_rel + (sl - v('asleep_h'));
  G.onset_h = bt;  if(F.onset_shift!=null) G.onset_shift = F.onset_shift + (bt - v('onset_h'));
  const s0 = Math.expm1(v('log_steps')); G.log_steps = Math.log1p(st);
  if(F.steps_rel!=null && F.log_steps!=null){ const usual = s0/(1+F.steps_rel); G.steps_rel = st/usual - 1; }
  G.hr_low_rel = hr;
  const p = WatchCore.predict(G, WATCH_MODEL).pred, d = p - F.pred;
  $('#fiPred').innerHTML = `${fmt(p)}<small>ms</small>`;
  $('#fiDelta').textContent = Math.abs(d) < 0.05 ? `Same as the forecast (${fmt(F.pred)} ms)` : `${d>0?'+':''}${fmt(d,1)} ms vs the forecast (${fmt(F.pred)} ms)`;
}
['sl','bt','st','hr'].forEach(k => $('#fi_'+k).addEventListener('input', fiCalc));
$('#fiReset').onclick = () => fiSync(fiBase);

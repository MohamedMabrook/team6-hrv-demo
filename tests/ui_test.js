// Opens the demo page in headless Chromium, loads exports, moves the sliders and reports any page errors.
// npm install playwright && npx playwright install chromium   (once)
// node tests/ui_test.js demo/readiness_demo.html sample_data/export.xml sample_data/whoop_sample/physiological_cycles.csv [more export files...]
const { chromium } = require('playwright');
const path = require('path');
const setR = (p, sel, v) => p.$eval(sel, (e, v) => { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); }, v);
(async () => {
  const [html, ...files] = process.argv.slice(2);
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1360, height: 900 } });
  const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await p.goto('file://' + path.resolve(html)); await p.waitForTimeout(1500);
  console.log('tabs:', (await p.locator('.nav').innerText()).replace(/\s+/g, ' '));
  console.log('study participant score:', await p.locator('#wiScore').innerText());
  await setR(p, '#wi_hrv', 20); await p.waitForTimeout(400);
  console.log('what-if HRV 20 ms:', await p.locator('#wiScore').innerText(), '|', await p.locator('#wiDelta').innerText());
  await p.click('#wiReset'); await p.waitForTimeout(1200);
  await p.setInputFiles('#yFile', files.map(f => path.resolve(f)));
  await p.waitForFunction(() => /Loaded|Couldn/.test(document.querySelector('#yStatus').textContent), null, { timeout: 180000 });
  console.log('load:', await p.locator('#yStatus').innerText());
  for (const k of await p.$$eval('#pSel option', o => o.map(x => x.value).filter(v => v.startsWith('up:')))) {
    await p.selectOption('#pSel', k); await p.waitForTimeout(1300);
    const before = (await p.locator('#fiPred').innerText()).replace(/\s+/g, '');
    await setR(p, '#fi_sl', 4); await setR(p, '#fi_st', 25000);
    console.log(`${k}: ${await p.locator('#dateL').innerText()} | readiness ${await p.locator('#wiScore').innerText()} | forecast ${before} | 4 h sleep + 25k steps: ${await p.locator('#fiDelta').innerText()}`);
  }
  console.log('errors:', JSON.stringify(errs));
  await b.close(); process.exit(errs.length ? 1 : 0);
})();

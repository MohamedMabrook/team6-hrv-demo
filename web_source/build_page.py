"""Build the demo page: Your watch (the Today view, fed by Apple Watch / Oura / WHOOP uploads) + Q&A.
Removes the Try it and Findings tabs and renames Science to Q&A.

python web_source/build_page.py demo/readiness_demo_original.html models/pooled_devices/browser_model.json web_source/watch_sci.json demo/readiness_demo.html
Needs watch_core.js, devices_core.js, you_top.html, you_forecast.html, you_check.html, you_ui.js and watch_sci.html next to it."""
import sys, json
from pathlib import Path
here = Path(__file__).parent
src, model, sci, out = sys.argv[1:5]
h = Path(src).read_text(encoding="utf-8")
read = lambda f: (here / f).read_text(encoding="utf-8")

def sub(old, new):
    global h
    n = h.count(old)
    assert n == 1, f"expected one match for {old[:70]!r}, found {n}"
    h = h.replace(old, new)

def cut(start, end):
    """remove from start marker up to (not including) end marker"""
    global h
    assert h.count(start) == 1 and h.count(end) == 1, f"markers not unique: {start[:40]!r} / {end[:40]!r}"
    a, b = h.index(start), h.index(end)
    assert a < b
    h = h[:a] + h[b:]

# ---- markup: drop Try it + Findings, merge upload into Today, Science -> Q&A
cut("<!-- ======================= TRY IT", "<!-- ======================= SCIENCE")
sub('<section class="tab on" id="t-today">\n  <div class="bar">', '<section class="tab on" id="t-today">\n' + read("you_top.html") + '  <div class="bar">')
sub('<div class="hero rise" id="heroT"></div>\n', '<div class="hero rise" id="heroT"></div>\n' + read("you_forecast.html"))
sub('id="cHRV"></div>\n</section>', 'id="cHRV"></div>\n' + read("you_check.html") + '</section>')
sub('<button role="tab" data-tab="today" aria-selected="true"><span data-icon="sun"></span>Today</button>',
    '<button role="tab" data-tab="today" aria-selected="true"><span data-icon="heart"></span>Your watch</button>')
sub('  <button role="tab" data-tab="try" aria-selected="false"><span data-icon="sliders"></span>Try it</button>\n', '')
sub('  <button role="tab" data-tab="find" aria-selected="false"><span data-icon="bulb"></span>Findings</button>\n', '')
sub('<span data-icon="flask"></span>Science</button>', '<span data-icon="info"></span>Q&amp;A</button>')
sub('Behind the <em>science</em>', 'Questions &amp; <em>answers</em>')
sub('<details class="acc"><summary><span class="ic" data-icon="filter">', read("watch_sci.html") + '\n  <details class="acc"><summary><span class="ic" data-icon="filter">')

# ---- engine + model as globals before the main script
glob = ("<script>\n" + read("watch_core.js") + "\n" + read("devices_core.js") +
        "\nconst WATCH_MODEL = " + json.dumps(json.load(open(model)), separators=(",", ":")) +
        ";\nconst WATCH_SCI = " + json.dumps(json.load(open(sci)), separators=(",", ":")) + ";\n</script>\n")
sub("<script>\n{", glob + "<script>\n{")

# ---- main script
sub("$('#fIc').innerHTML = icon('spark', 20, '#f4c470');\n", "")
sub("  if(name==='try') renderSim(true);\n  if(name==='find') renderFind();\n", "")
sub("if(name==='sci') renderSci();", "if(name==='sci'){ renderSci(); renderWatchSci(); }")
sub("$('#pSel').innerHTML = people.map(p=>`<option value=\"${esc(p)}\">${esc(p.replace('par_','Participant '))} · ${D.participants[p].length} nights</option>`).join('');\n", "")
sub("function rowsInRange(){ const all=D.participants[state.p];", "function rowsInRange(){ const all=rowsOf(state.p);")
sub("function computeDom(){ const all=D.participants[state.p];", "function computeDom(){ const all=rowsOf(state.p);")
sub("<p class=\"note\">Our model guesses each night's HRV a day ahead. On people it had never seen, it was typically off by about ${Math.round(D.modelA.results.find(x=>x.model==='Ridge: physiology').MAE)} ms.</p>",
    "<p class=\"note\">${fcNote()}</p>")
sub("ST[r[C.status]].w]]});\n}\nconst hRS", "ST[r[C.status]].w]]});\n  renderYou();\n}\nconst hRS")
cut("/* ---------- TRY IT ---------- */", "/* ---------- SCIENCE ---------- */")
sub("SL.forEach(s=>$('#s_'+s).value=PRESETS.normal.v[s]);\ndocument.querySelector('[data-preset=normal]').classList.add('on');\n", "")
sub("/* ---------- boot ---------- */", read("you_ui.js") + "\n/* ---------- boot ---------- */")

for gone in ["renderSim", "renderFind", "PRESETS", "#presets", 'id="t-try"', 'id="t-find"']:
    assert gone not in h, f"leftover reference: {gone}"
Path(out).write_text(h, encoding="utf-8")
print("wrote", out, f"{len(h)/1024:.0f} KB")

"""Insert the 'Your watch' tab and the cross-device Science section into the Team 6 demo page.
python build_watch_tab.py ORIGINAL.html browser_model.json watch_sci.json OUT.html"""
import sys, json
from pathlib import Path
here = Path(__file__).parent
src, model, sci, out = sys.argv[1:5]
h = Path(src).read_text(encoding="utf-8")

def once(hay, needle):
    assert hay.count(needle) == 1, f"expected one match for: {needle[:60]!r} (found {hay.count(needle)})"
    return needle

# 1. new section before </main>
h = h.replace(once(h, "</main>"), (here / "watch_tab.html").read_text(encoding="utf-8") + "</main>")
# 2. Science: new section before 'Cleaning the data'
anchor = '<details class="acc"><summary><span class="ic" data-icon="filter">'
h = h.replace(once(h, anchor), (here / "watch_sci.html").read_text(encoding="utf-8") + "\n  " + anchor)
# 3. nav button before Science
nav = '<button role="tab" data-tab="sci"'
h = h.replace(once(h, nav), '<button role="tab" data-tab="watch" aria-selected="false"><span data-icon="heart"></span>Your watch</button>\n  ' + nav)
# 4. tab switching
h = h.replace(once(h, "if(name==='sci') renderSci();"), "if(name==='sci'){ renderSci(); renderWatchSci(); }\n  if(name==='watch') renderWatch(true);")
# 5. engine + model + results as globals, before the main script
main_open = "<script>\n{"
core = (here / "watch_core.js").read_text(encoding="utf-8")
glob = ("<script>\n" + core + "\nconst WATCH_MODEL = " + json.dumps(json.load(open(model)), separators=(",", ":")) +
        ";\nconst WATCH_SCI = " + json.dumps(json.load(open(sci)), separators=(",", ":")) + ";\n</script>\n")
h = h.replace(once(h, main_open), glob + main_open)
# 6. tab code inside the main block (it uses the page's helpers)
tail = "\n}\n</script>\n</body>"
h = h.replace(once(h, tail), "\n" + (here / "watch_ui.js").read_text(encoding="utf-8") + tail)
Path(out).write_text(h, encoding="utf-8")
print("wrote", out, len(h), "bytes")

import sys, asyncio
from playwright.async_api import async_playwright
page_path, xml, outdir = sys.argv[1:4]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        pg = await b.new_page(viewport={"width": 1200, "height": 900})
        errs = []
        pg.on("console", lambda m: errs.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errs.append(str(e)))
        await pg.goto("file://" + page_path); await pg.wait_for_timeout(1500)
        await pg.screenshot(path=f"{outdir}/0_today.png")
        await pg.click('.nav button[data-tab="watch"]'); await pg.wait_for_timeout(400)
        await pg.set_input_files("#wFile", xml)
        await pg.wait_for_selector("#wOut", state="visible", timeout=60000); await pg.wait_for_timeout(1800)
        print("status:", await pg.inner_text("#wStatus"))
        print("pred:", await pg.inner_text("#wPred"), "|", await pg.inner_text("#wPredMsg"))
        print("gauge:", await pg.inner_text("#heroW .gnum"), await pg.inner_text("#heroW .glab"))
        await pg.screenshot(path=f"{outdir}/1_watch.png", full_page=True)
        # tap an earlier night on the chart
        await pg.locator("#wChart").scroll_into_view_if_needed(); box = await pg.locator("#wChart svg rect").last.bounding_box()
        await pg.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] / 2); await pg.wait_for_timeout(600)
        print("after tap:", await pg.inner_text("#wPredMsg"))
        await pg.click('.nav button[data-tab="sci"]'); await pg.wait_for_timeout(400)
        await pg.click("text=Across devices: Apple Watch, Oura and WHOOP"); await pg.wait_for_timeout(500)
        el = pg.locator("details:has-text('Across devices')")
        await el.screenshot(path=f"{outdir}/2_science.png")
        await pg.set_viewport_size({"width": 390, "height": 844}); await pg.click('.nav button[data-tab="watch"]'); await pg.wait_for_timeout(1500)
        await pg.screenshot(path=f"{outdir}/3_mobile.png", full_page=False); print("mobile headline:", await pg.inner_text("#heroW .hl"), "|", await pg.inner_text("#heroW .hm"))
        print("errors:", errs)
        await b.close()
asyncio.run(main())

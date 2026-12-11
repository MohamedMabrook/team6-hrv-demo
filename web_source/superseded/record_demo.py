import sys, asyncio
from playwright.async_api import async_playwright
page_path, xml, outdir = sys.argv[1:4]
async def smooth_scroll(pg, dy, steps=30, pause=40):
    for _ in range(steps):
        await pg.mouse.wheel(0, dy / steps); await pg.wait_for_timeout(pause)
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        ctx = await b.new_context(viewport={"width": 1280, "height": 800}, record_video_dir=outdir, record_video_size={"width": 1280, "height": 800})
        pg = await ctx.new_page()
        await pg.goto("file://" + page_path); await pg.wait_for_timeout(2200)
        await pg.mouse.move(700, 770); await pg.wait_for_timeout(300)
        await pg.click('.nav button[data-tab="watch"]'); await pg.wait_for_timeout(1500)
        await pg.hover("#wDrop"); await pg.wait_for_timeout(900)
        await pg.set_input_files("#wFile", xml)          # same path as choosing the file in the picker
        await pg.wait_for_selector("#wOut", state="visible", timeout=60000); await pg.wait_for_timeout(2500)
        await smooth_scroll(pg, 520); await pg.wait_for_timeout(1500)
        await smooth_scroll(pg, 640); await pg.wait_for_timeout(1800)
        await smooth_scroll(pg, 520); await pg.wait_for_timeout(800)
        box = await pg.locator("#wChart svg rect").last.bounding_box()
        for f in (0.2, 0.4, 0.6, 0.8):                    # hover along the chart to show the tooltips
            await pg.mouse.move(box["x"] + box["width"] * f, box["y"] + box["height"] * 0.5, steps=12); await pg.wait_for_timeout(500)
        await pg.mouse.click(box["x"] + box["width"] * 0.5, box["y"] + box["height"] * 0.5); await pg.wait_for_timeout(900)
        await smooth_scroll(pg, -900); await pg.wait_for_timeout(2200)
        await smooth_scroll(pg, 1500); await pg.wait_for_timeout(2000)
        await pg.click('.nav button[data-tab="sci"]'); await pg.wait_for_timeout(1200)
        await pg.locator("text=Across devices: Apple Watch, Oura and WHOOP").scroll_into_view_if_needed(); await pg.wait_for_timeout(600)
        await pg.click("text=Across devices: Apple Watch, Oura and WHOOP"); await pg.wait_for_timeout(1000)
        await smooth_scroll(pg, 650); await pg.wait_for_timeout(1800)
        await smooth_scroll(pg, 700); await pg.wait_for_timeout(1800)
        await smooth_scroll(pg, 700); await pg.wait_for_timeout(2000)
        await ctx.close(); await b.close()
asyncio.run(main())

# -*- coding: utf-8 -*-
"""#25 印迹 1.0.0：20 张已知真值图片的盲测。逐张上传，读取五项检查状态。"""
import os, json, time, re
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS = os.path.join(HERE, "corpus20")
SHOTS = os.path.join(HERE, "shots")
BASE = "http://127.0.0.1:4177/"
truth = json.load(open(os.path.join(CORPUS, "truth.json"), encoding="utf-8"))

SHOT_FOR = {"N01-meadow.png", "E01-meadow.png", "M01-meadow.png", "B01-arch.png"}
rows, errors = [], []


def run():
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1440, "height": 960}, locale="zh-CN")
        page = ctx.new_page()
        page.on("pageerror", lambda e: errors.append(str(e)))
        for i, item in enumerate(truth, 1):
            path = os.path.join(CORPUS, item["file"])
            t0 = time.time()
            page.goto(BASE, wait_until="domcontentloaded")
            page.wait_for_selector('input[aria-label="选择图片"]', state="attached")
            page.set_input_files('input[aria-label="选择图片"]', path)
            try:
                page.wait_for_selector(".check-item:nth-child(5) .state", timeout=120000)
            except Exception as e:
                rows.append(dict(file=item["file"], error=str(e)[:120]))
                print(f"{i:02d} {item['file']:<22} TIMEOUT")
                continue
            page.wait_for_timeout(300)
            states = [t.strip() for t in page.locator(".check-item .state").all_inner_texts()]
            summaries = [t.strip() for t in page.locator(".check-item small").all_inner_texts()]
            dt = round(time.time() - t0, 1)
            got_exp = states[0] == "已检出"
            got_imp = states[1] in ("已检出", "待复核")
            ok = got_exp == item["explicit"] and got_imp == item["implicit"]
            rows.append(
                dict(
                    file=item["file"],
                    truth_explicit=item["explicit"],
                    truth_implicit=item["implicit"],
                    states=states,
                    summaries=summaries,
                    got_explicit=got_exp,
                    got_implicit=got_imp,
                    correct=ok,
                    seconds=dt,
                    note=item["note"],
                )
            )
            print(
                f"{i:02d} {item['file']:<22} {'OK ' if ok else 'MISS'} "
                f"exp={got_exp!s:<5}(truth {item['explicit']!s:<5}) imp={got_imp!s:<5}(truth {item['implicit']!s:<5}) "
                f"{dt}s {states}"
            )
            if item["file"] in SHOT_FOR:
                page.screenshot(path=os.path.join(SHOTS, "20-" + item["file"].split("-")[0] + ".png"))
        # 登记表导出验证（素材库为空，导出作品自查登记表）
        page.get_by_role("button", name="自查记录").click()
        page.wait_for_timeout(600)
        with page.expect_download(timeout=30000) as dl:
            page.get_by_role("button", name="导出登记表").click()
        download = dl.value
        dest = os.path.join(HERE, "downloads", download.suggested_filename)
        download.save_as(dest)
        print("registry:", download.suggested_filename, os.path.getsize(dest))
        toast = page.locator(".toast").inner_text() if page.locator(".toast").count() else ""
        print("toast:", toast.strip())
        page.screenshot(path=os.path.join(SHOTS, "25-registry-export.png"))
        ctx.close()
        browser.close()


run()
correct = sum(1 for r in rows if r.get("correct"))
result = dict(total=len(rows), correct=correct, rows=rows, pageerrors=errors)
with open(os.path.join(HERE, "result20.json"), "w", encoding="utf-8") as f:
    json.dump(result, f, ensure_ascii=False, indent=2)
print(f"\nSUMMARY {correct}/{len(rows)} correct; pageerrors={len(errors)}")
for r in rows:
    if not r.get("correct"):
        print("  MISS:", r["file"], r.get("states"), r.get("summaries"))
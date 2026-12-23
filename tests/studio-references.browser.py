"""Offline end-to-end studio references; use a fresh browser context, no HTTP or model calls."""
import base64
import os
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright
from browser_fixture import load_fixture_script

ROOT = Path(__file__).resolve().parents[1]
BROWSER = os.environ.get("BROWSER_EXECUTABLE", "C:/Program Files/Google/Chrome/Application/chrome.exe")
BUNDLE = r"""
const {outputFiles}=require('esbuild').buildSync({
  entryPoints:['src/main.tsx'],write:false,platform:'browser',bundle:true,jsx:'automatic',minify:true,
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  tsconfig:'tsconfig.app.json', loader:{'.css':'empty'}
})
process.stdout.write(outputFiles[0].text)
"""


def verify(page):
    page.set_default_timeout(3500)
    errors, posts = [], []
    page.on("pageerror", lambda error: (errors.append(str(error)), print(error)))
    def intercept(route):
        if route.request.url == "http://127.0.0.1/studio":
            route.fulfill(body='<div id="root"></div>', content_type="text/html")
        else:
            if route.request.method != "GET":
                posts.append(route.request.method)
            route.abort()
    page.route("**/*", intercept)
    page.goto("http://127.0.0.1/studio")
    uri = page.evaluate("""() => {
        localStorage.pose_atlas_api_config_v3 = JSON.stringify({activeProvider:'gpt'})
        localStorage.t8_photo_locks_v1 = JSON.stringify({portrait:true})
        const url = document.createElement('canvas').toDataURL()
        localStorage.pose_atlas_recipe_v3 = JSON.stringify({
            portrait:{id:'a',标题:'人像甲',发型名称:'人像甲',原图:url,缩略图:url},
            costume:null,pose:null,extraImages:[{id:'x',name:'配饰',url},{id:'y',name:'背景',url}]
        })
        return url
    }""")
    js = subprocess.check_output(["node", "-e", BUNDLE], cwd=ROOT)
    load_fixture_script(page, js)
    button = lambda label: page.get_by_role("button", name=label, exact=True)
    editor = page.get_by_label("提示词编辑器", exact=True)
    editor.wait_for()
    page.wait_for_function("() => [...document.querySelectorAll('button')].some(el => !el.disabled && el.textContent.includes('生成角色图'))")
    good = {"name":"后续图.png", "mimeType":"image/png", "buffer":base64.b64decode(uri.split(',')[1])}
    invalid = {"name":"损坏图.png", "mimeType":"image/png", "buffer":b"invalid"}
    def fill_upload(files):
        page.locator('input[type=file][multiple][accept="image/*"]').first.set_input_files(files)
    editor.fill("图2用于配色，[[ref:portrait]]作为人物")
    editor.evaluate("(e)=>e.setSelectionRange(12,12)")
    button("插入姿势引用").click()
    assert editor.input_value() == "图2用于配色，[[ref:portrait]][[ref:pose]]作为人物"
    editor.fill("保留图2")
    editor.press("End")
    # The caret commit must not overwrite a subsequent, intentional edit.
    button("插入人像引用").evaluate("""button => {
        const frame = window.requestAnimationFrame, held = []
        window.requestAnimationFrame = cb => held.push(cb)
        try { button.click() } finally { window.requestAnimationFrame = frame }
        window.flushInsertFrames = () => held.forEach(cb => cb(performance.now()))
    }""")
    actual = editor.evaluate("""input => {
        input.focus()
        input.setSelectionRange(1,1)
        window.flushInsertFrames()
        return input.selectionStart
    }""")
    assert actual == 1, f"stale caret callback moved the new selection to {actual}"
    warning = page.get_by_text("请核对手写提示词中的图号，系统未修改提示词。", exact=True)
    assert not warning.count()
    assert button("前移附图 1").is_disabled() and button("后移附图 2").is_disabled()
    button("后移附图 1").click()
    warning.wait_for()
    assert editor.input_value() == "保留图2[[ref:portrait]]", repr(editor.input_value())
    page.get_by_text("图2：原：附加图 · 配饰 → 现：附加图 · 背景", exact=True).wait_for()
    note = lambda n: page.get_by_label(f"附图 {n} 备注", exact=True)
    assert note(1).input_value() == "背景" and note(2).input_value() == "配饰"
    button("前移附图 2").click()
    warning.wait_for(state="hidden")
    assert note(1).input_value() == "配饰"
    print("OK: intact role tokens, anchored prompts, reversible reorder and number warning")
    page.once("dialog", lambda d:d.dismiss())
    button("清除人像参考图").click()
    assert button("清除人像参考图").is_visible()
    page.once("dialog", lambda d:d.accept())
    button("清除人像参考图").click()
    button("上传人像参考图").wait_for()
    assert button("人像换一个").is_disabled()
    button("解锁人像").click()
    assert button("人像换一个").is_enabled()
    print("OK: cancellation retains lock, confirmed clear permits unlocking an empty slot")
    with page.expect_file_chooser() as event:
        button("上传附加参考图").press("Enter")
    event.value.set_files([invalid, good, {**good,"name":"最后图.png"}])
    note(4).wait_for()
    assert [note(n).input_value() for n in (3,4)] == ["后续图","最后图"]
    note(3).fill("补光")
    button("移除附图 4").click()
    assert note(3).input_value() == "补光" and not note(4).count()
    print("OK: keyboard upload, skip broken files, ordered insertion, rename and remove")
    page.evaluate("""() => {
        const read = FileReader.prototype.readAsDataURL
        FileReader.prototype.readAsDataURL = function(file) {
          FileReader.prototype.readAsDataURL = read
          window.resumeRead = () => read.call(this, file)
        }
    }""")
    fill_upload([{**good,"name":"迟到图.png"}])
    page.wait_for_function("!!window.resumeRead")
    assert button("生成角色图").is_disabled()
    button("移除附图 2").click()
    page.evaluate("window.resumeRead()")
    page.locator('button[aria-label="上传附加参考图"][aria-busy="false"]').wait_for()
    assert not note(3).count()
    assert not errors and not posts, (errors,posts)
    print("OK: no stale upload after a recipe change, no POSTs or page errors")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=BROWSER, args=["--disable-background-networking","--disable-sync"])
        try:
            verify(browser.new_page(locale="zh-CN"))
        finally:
            browser.close()

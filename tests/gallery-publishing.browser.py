"""No network: intercept every request, serve local app files and a fake upload failure only."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import os

DIST = Path(__file__).resolve().parents[1] / "dist"
ORIGIN = "http://127.0.0.1:19991"
FIXTURE = """
localStorage.pose_atlas_api_config_v3 = JSON.stringify({
  activeProvider: 'seedance', providers:{seedance:{apiKey:'gallery-offline-fixture'}}
})
const canvas = document.createElement('canvas')
canvas.width = canvas.height = 48
canvas.getContext('2d').fillRect(0,0,48,48)
localStorage.pose_atlas_history_v3 = JSON.stringify([
  {id:'example', createdAt:Date.now(), imageUrl:canvas.toDataURL(),
   model:'fake-model',provider:'seedance',recipeSummary:'sample',prompt:'never public'}
])
"""


def check(browser):
    ctx = browser.new_context(locale="zh-CN", service_workers="block")
    ctx.add_init_script(script=FIXTURE)
    requests = []
    errors = []

    def route(req):
        url = req.request.url
        if not url.startswith(ORIGIN + "/"):
            req.abort()
            return
        path = urlsplit(url).path
        if path == "/api/proxy":
            requests.append(req.request.headers["x-target-url"].split("/")[-1])
            req.fulfill(status=400, json={})
            return
        asset = (DIST / ("index.html" if path in ("/history", "/gallery") else path.lstrip("/"))).resolve()
        if asset.is_relative_to(DIST) and asset.is_file():
            req.fulfill(path=str(asset))
        else:
            req.fulfill(status=404, json={})

    ctx.route("**/*", route)
    page = ctx.new_page()
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.set_default_timeout(6000)
    try:
        page.goto(ORIGIN + "/history")
        def button(name):
            return page.get_by_role("button", name=name, exact=True)

        button("发到画廊").first.click()
        title = page.get_by_label("作品标题", exact=True)
        prompt = page.get_by_role("dialog", name="发到真真 AI 画廊").locator("textarea")
        model = page.get_by_label("实际模型 ID", exact=True)
        assert prompt.input_value() == ""
        title.fill("Example title")
        prompt.fill("My description")
        model.fill("reviewed-model")
        button("准备发布预览").click()
        page.get_by_alt_text("待发布的生成图", exact=True).wait_for()
        title.press("Enter")
        page.wait_for_timeout(300)
        model.press("Enter")
        page.wait_for_timeout(300)
        print("requests after Enter:", requests)
        page.keyboard.press("Escape")
        button("发到画廊").first.click()
        draft = (title.input_value(), prompt.input_value(), model.input_value())
        print("reopened draft:", draft)
        assert not requests and not errors
        assert draft == ("Example title", "My description", "reviewed-model")
        button("准备发布预览").click()
        page.get_by_alt_text("待发布的生成图", exact=True).wait_for()
        button("确认公开发布").evaluate("(b) => { b.click(); b.click() }")
        page.get_by_text("画廊拒绝了作品信息，请检查标题、提示词和模型。", exact=True).wait_for()
        assert requests == ["upload"] and not errors
        assert prompt.input_value() == "My description"
        print("explicit double click: one failed local upload, no creation, draft retained")
        page.evaluate("""async () => {
          const db = await new Promise(resolve => {
            const req = indexedDB.open('pose_atlas_studio_db')
            req.onsuccess = () => resolve(req.result)
          })
          await new Promise(resolve => {
            const tx = db.transaction('kv_store','readwrite')
            const store = tx.objectStore('kv_store')
            store.put({'result:example':true},'t8_manual_privacy_marks_v1')
            store.put({
              example:{historyId:'example',title:'HIDDEN_TITLE',id:1,createdAt:4,status:'published',slug:'hidden'},
              another:{historyId:'another',title:'VISIBLE_TITLE',id:2,createdAt:5,status:'published',slug:'visible'}
            },'pose_atlas_gallery_publications_v1')
            tx.oncomplete = resolve
          })
          db.close()
        }""")
        page.goto(ORIGIN + "/gallery")
        page.get_by_text("VISIBLE_TITLE", exact=True).wait_for()
        assert not page.get_by_text("HIDDEN_TITLE", exact=True).count()
        assert not page.locator('a[href$="/hidden"]').count()
        print("private publication record hidden; unrelated record remains visible")
        page.add_init_script("""const get = IDBObjectStore.prototype.get
          IDBObjectStore.prototype.get = function(key) {
            if (key === 'pose_atlas_gallery_publications_v1') throw Error('test read failure')
            return get.call(this, key)
          }""")
        page.reload()
        page.get_by_text("无法使用本地发布记录，请检查浏览器存储。", exact=True).wait_for()
        assert requests == ["upload"] and not errors
        print("publication storage read failure is visible; no remote requests")
    except Exception:
        print("requests", requests, "errors", errors)
        print(page.locator("body").inner_text()[:1300])
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    exe = Path(os.environ.get("BROWSER_EXECUTABLE", "C:/Program Files/Google/Chrome/Application/chrome.exe"))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=str(exe) if exe.is_file() else None,
                                      args=["--disable-background-networking", "--disable-sync"])
        try:
            check(browser)
        finally:
            browser.close()

"""Offline named-draft QA against an existing dist. All requests intercepted in an isolated context."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
ORIGIN = "http://127.0.0.1:19994"
INIT = """
localStorage.pose_atlas_api_config_v3 = JSON.stringify({
    activeProvider:'gpt', providers:{gpt:{model:'custom',customModel:'fixture-portrait-1'}}
})
window.draftRow = async function(op, name) {
    const db = await new Promise(resolve => {
        const open = indexedDB.open('pose_atlas_studio_db')
        open.onsuccess = () => resolve(open.result)
    })
    try {
        return await new Promise((resolve, reject) => {
            const tx = db.transaction('kv_store','readwrite')
            const store = tx.objectStore('kv_store')
            const key = 'pose_atlas_named_drafts_v1'
            const read = store.get(key)
            let row
            read.onsuccess = () => {
                const rows = read.result || []
                row = rows.find(x => x.name===name)
                if (!row || !op) return
                if (op==='reimport') row.draft.prompt = row.draft.prompt.replace('alpha','bravo')
                if (op==='missing') delete row.draft.options.models.gpt
                if (op==='invalidTime') row.updatedAt = Number.MAX_SAFE_INTEGER
                store.put(rows,key)
            }
            tx.oncomplete = () => resolve(row && {prompt:row.draft.prompt,revision:row.revision})
            tx.onabort = () => reject(tx.error)
        })
    } finally {db.close()}
}
"""


def check(browser):
    context = browser.new_context(locale="zh-CN", service_workers="block")
    context.add_init_script(script=INIT)
    errors, posts = [], []

    def intercept(route):
        url = route.request.url
        path = urlsplit(url).path
        if route.request.method != "GET" or path.startswith('/api/'):
            posts.append(route.request.method)
            route.abort()
            return
        if not url.startswith(ORIGIN + "/"):
            route.abort()
            return
        file = (DIST / ('index.html' if path == '/studio' else path.lstrip('/'))).resolve()
        if file.is_relative_to(DIST) and file.is_file():
            route.fulfill(path=str(file))
        else:
            route.fulfill(status=404, json={})

    context.route("**/*", intercept)
    page = context.new_page()
    page.set_default_timeout(4500)
    page.on("pageerror", lambda error: errors.append(str(error)))
    try:
        page.goto(ORIGIN + "/studio")
        shelf = page.get_by_role("dialog", name="草稿架", exact=True)
        trigger = page.get_by_role("button", name="草稿架", exact=True)
        prompt = page.get_by_label("提示词编辑器", exact=True)
        name = shelf.get_by_label("草稿名称", exact=True)
        def button(text):
            return shelf.get_by_role("button", name=text, exact=True)
        def action(row, text):
            shelf.get_by_role('listitem').filter(has_text=row).get_by_role('button', name=text, exact=True).click()
        def stored(row, operation=None):
            return page.evaluate("([op,name])=>window.draftRow(op,name)", [operation,row])

        trigger.wait_for()
        prompt.fill("alpha\nbeta\ngamma\ndelta\nepsilon\nlast line")
        trigger.click()
        name.fill("\u200b")
        assert button('保存当前草稿').is_disabled()
        name.fill('图 Ａ')
        name.evaluate("el=>{el.form.requestSubmit();el.form.requestSubmit()}")
        shelf.get_by_text("图 A", exact=True).wait_for()
        page.wait_for_timeout(200)
        assert not shelf.get_by_role('alert').count()
        assert stored("图 A")["revision"] == 1
        print("1: invisible name blocked, double submit saved one draft with no misleading alert")
        name.fill("图 a")
        button("保存当前草稿").click()
        button("确认覆盖草稿").wait_for()
        assert stored("图 A")["revision"] == 1
        button("取消").click()
        action("图 A","预览并恢复")
        assert 'fixture-portrait-1' in shelf.inner_text()
        text = shelf.get_by_text('last line')
        assert text.evaluate("el=>el.scrollHeight<=el.clientHeight+1||getComputedStyle(el).overflowY==='auto'")
        print("2: actual custom model ID and full prompt readable in preview")
        button('取消').click()
        name.fill("另一份")
        action("图 A", "覆盖草稿")
        button("确认覆盖草稿").click()
        name.wait_for()
        assert name.input_value() == "另一份"
        assert stored("图 A")["revision"] == 2
        print("3: normalized duplicate required confirmation; updating a row preserved another typed name")
        name.fill('待删')
        button("保存当前草稿").click()
        shelf.get_by_text("待删",exact=True).wait_for()
        action("待删","删除草稿")
        stored("待删","reimport")
        button("确认删除草稿").click()
        name.wait_for()
        assert stored("待删")["prompt"].startswith("bravo")
        shelf.get_by_text("此草稿已在其他页面更改，请重新打开后再操作。", exact=True).wait_for()
        print("4: stale delete did not remove an imported replacement with the same ID and revision")
        stored("待删","invalidTime")
        stored("图 A","missing")
        page.keyboard.press("Escape")
        prompt.fill("untouched")
        trigger.click()
        action("图 A","预览并恢复")
        button("确认恢复草稿").click()
        shelf.get_by_text("此草稿的模型或工作流不再匹配，未替换当前草稿。",exact=True).wait_for()
        assert prompt.input_value()=="untouched"
        action("待删","预览并恢复")
        button("确认恢复草稿").click()
        shelf.wait_for(state="hidden")
        assert prompt.input_value().startswith("bravo")
        assert not errors and not posts
        print("5: missing model left editor unchanged; valid replacement restored, 0 API requests")
    except Exception:
        print('errors:',errors,'requests:',posts)
        print(page.locator("body").inner_text()[-850:])
        raise
    finally:
        context.close()


if __name__ == "__main__":
    exe = Path(os.environ.get('BROWSER_EXECUTABLE', 'C:/Program Files/Google/Chrome/Application/chrome.exe'))
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=str(exe) if exe.is_file() else None,
            args=['--disable-background-networking', '--disable-sync'])
        try:
            check(browser)
        finally:
            browser.close()

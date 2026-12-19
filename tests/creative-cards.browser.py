"""Offline creative card QA against an existing dist. All requests intercepted in an isolated context."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"
ORIGIN = "http://127.0.0.1:19995"
INIT = """
localStorage.pose_atlas_api_config_v3 = JSON.stringify({activeProvider:'seedance',styleCardNote:'working note'})
window.fixtureCards = async function(op) {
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
            let rows
            read.onsuccess = () => {
                rows = read.result || []
                if (op==='init') {
                    const canvas=document.createElement('canvas')
                    canvas.width=canvas.height=64
                    canvas.getContext('2d').fillRect(0,0,60,60)
                    const png=canvas.toDataURL()
                    const portrait={id:'local-face',source:'upload',标题:'样片',发长:'短发',发型名称:'短发',分区:'样片',原图:png,缩略图:png}
                    const recipe={portrait,pose:null,costume:null,extraImages:[]}
                    store.put(recipe,'pose_atlas_recipe_v3')
                    rows=['current','work'].map((id,i)=>({id,revision:1,name:'target '+(i+1),bytes:200,updatedAt:1,
                      draft:{recipe,prompt:'alpha',options:{stylePreset:'none',activeProvider:'seedance',models:{seedance:{model:'qwen-image-global-2.1',customModel:''}},seedance:{}}}}))
                    store.put([{kind:'style',style:{preset:'film',note:'card note'},name:'style sample',id:'style-1',bytes:200,createdAt:1,revision:1},
                      {kind:'portrait',ref:portrait,name:'portrait sample',id:'face-1',bytes:200,createdAt:2,revision:1}],'t8_creative_cards_v1')
                }
                if (op==='replace') rows[1].draft.prompt='bravo'
                if (op) store.put(rows,key)
            }
            tx.oncomplete = () => resolve(rows.map(row=>({id:row.id,revision:row.revision,style:row.draft.options.stylePreset})))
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
        shelf = page.get_by_role('dialog', name='创作卡', exact=True)
        trigger = page.get_by_role('button', name='创作卡', exact=True)
        name = shelf.get_by_label('创作卡名称', exact=True)
        note = shelf.get_by_label('风格补充', exact=True)
        def button(text):
            return shelf.get_by_role('button', name=text, exact=True)
        def action(row, label='预览套用'):
            shelf.get_by_role('listitem').filter(has_text=row).get_by_role('button',name=label,exact=True).click()
        def storage(op=None):
            return page.evaluate("op => window.fixtureCards(op)",op)

        trigger.wait_for()
        storage("init")
        page.reload()
        trigger.click()
        button("风格卡").click()
        name.fill("typed title")
        note.fill("typed note")
        button('风格卡').click()
        assert (name.input_value(),note.input_value()) == ('typed title','typed note')
        name.fill("x"*41)
        assert button("保存到卡架").is_disabled()
        print("1: reselect preserved text, overlong name blocked")
        name.fill("test")
        button("角色卡").click()
        shelf.locator('summary').click()
        angle = shelf.get_by_label('角色正面',exact=True)
        angle.set_input_files({"name":"angle-local.png","mimeType":"image/png","buffer":b"fixture-not-submitted"})
        same = shelf.get_by_label("确认这些图与主参考是同一角色",exact=True)
        same.check()
        action('portrait sample')
        face = shelf.get_by_role("img", name="portrait sample",exact=True)
        face.wait_for()
        face.evaluate("img=>img.decode()")
        assert face.evaluate("img=>img.naturalWidth") == 64
        print("2: selected portrait shown in the actual confirmation")
        button("取消").click()
        shelf.get_by_text("angle-local.png",exact=True).wait_for()
        assert same.is_checked()
        button("移除 角色正面").click()
        assert not same.count()
        angle.set_input_files({"name":"angle-local.png","mimeType":"image/png","buffer":b"fixture-not-submitted"})
        assert not same.is_checked()
        button("移除 角色正面").click()
        print("3: after cancel, pending file visible and removable; reselect requires fresh confirmation")
        button("风格卡").click()
        assert (name.input_value(),note.input_value()) == ("test","typed note")
        action("style sample")
        destination=shelf.get_by_label('套用到哪个草稿',exact=True)
        destination.select_option(label='target 2')
        storage('replace')
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        expect(button("确认套用卡片")).to_be_disabled()
        assert all(row["revision"] == 1 for row in storage())
        print("4: refocus invalidated stale imported destination without modifying any draft")
        button('取消').click()
        action('style sample')
        assert destination.evaluate("el=>el.selectedOptions[0].text") == '当前工作台'
        button("确认套用卡片").click()
        shelf.wait_for(state="hidden")
        assert all(row["revision"] == 1 for row in storage())
        trigger.click()
        action("style sample")
        destination.select_option(label='target 1')
        button('确认套用卡片').click()
        name.wait_for()
        rows = {row["id"]:row for row in storage()}
        assert rows["current"]["style"] == 'film' and rows["current"]["revision"] == 2
        assert rows["work"]["style"] == 'none' and rows["work"]["revision"] == 1
        assert not errors and not posts
        print("5: workbench and named draft 'current' receive separate explicit actions; 0 API requests")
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

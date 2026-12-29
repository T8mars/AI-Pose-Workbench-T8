"""Isolated, network-free settings checks. Use the existing dist; loopback assets only, no real account."""
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import re
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

DIST = Path(__file__).resolve().parents[1] / "dist"


# Serve production chunks over loopback as the desktop app does. Do not pass
# multi-megabyte JS modules through Playwright's mocked response transport.
class StaticAssets(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if not re.fullmatch(r'/assets/[a-zA-Z0-9_.-]+\.(js|css|woff2)', path):
            self.send_error(404)
            return
        file = (DIST / path.lstrip('/')).resolve()
        if not file.is_relative_to(DIST) or not file.is_file():
            self.send_error(404)
            return
        mime = {'.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2'}
        data = file.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', mime[file.suffix])
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


INIT = """
if (!localStorage.pose_atlas_api_config_v3) {
  localStorage.pose_atlas_api_config_v3 = JSON.stringify({
    activeProvider:'gpt',useProxy:true,comfyuiParams:{configVersion:3},
    providers:{gpt:{model:'fixture-model'}, comfyui:{baseUrl:'/comfy'}}
  })
}
const save = Storage.prototype.setItem
Storage.prototype.setItem = function(key,value) {
  if (key==='pose_atlas_api_config_v3' && window.fixtureDeny) throw new DOMException('test', 'QuotaExceededError')
  return save.call(this,key,value)
}
"""


def run(browser, origin):
    ctx = browser.new_context(locale='zh-CN', service_workers='block')
    ctx.add_init_script(script=INIT)
    errors, posts = [], []

    def intercept(route):
        url = route.request.url
        if route.request.method != "GET":
            posts.append(route.request.method)
            route.abort()
            return
        if not url.startswith(origin + "/"):
            route.abort()
            return
        path = urlsplit(url).path
        if path.startswith('/assets/'):
            route.continue_()
            return
        if path.startswith('/comfy'):
            route.fulfill(json={'system': {'comfyui_version': 'fixture'}})
            return
        file = (DIST / ('index.html' if path == '/settings' else path.lstrip('/'))).resolve()
        if file.is_relative_to(DIST) and file.is_file():
            route.fulfill(path=str(file))
        else:
            route.fulfill(status=404, json={})

    ctx.route('**/*', intercept)
    page = ctx.new_page()
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(5000)
    try:
        page.goto(origin + '/settings')
        def button(name):
            return page.get_by_role('button',name=name,exact=isinstance(name,str))
        def value(name):
            return page.evaluate("name => {const c=JSON.parse(localStorage.pose_atlas_api_config_v3);return {proxy:c.useProxy,model:c.providers.gpt.model,port:c.providers.comfyui.baseUrl}[name]}",name)
        def msg(name):
            return page.get_by_text(name,exact=True).count()>0

        gpt = button(re.compile('^OpenAI GPT Image'))
        gpt.wait_for()
        model = page.get_by_label('自定义模型 ID', exact=True)
        assert model.input_value() == 'fixture-model' and value('model') == 'custom'
        model.fill('   ')
        button('保存并应用到合成台').click()
        page.get_by_text('请选择或填写有效的模型名称', exact=True).first.wait_for()
        assert not msg('配置已保存')
        model.fill('fixture-model')
        print('migrated preset is editable; empty custom model not confirmed')
        gpt.click()
        page.wait_for_timeout(150)
        assert value('proxy') is True
        print('current provider reselect keeps proxy enabled')
        button(re.compile('^本地 ComfyUI')).first.click()
        port = page.get_by_label('ComfyUI 监听端口',exact=True)
        port.fill('65536')
        button('保存并应用到合成台').click()
        page.wait_for_timeout(200)
        page.get_by_text('请输入 1–65535 的端口，或选择使用自动识别。', exact=True).first.wait_for()
        assert not msg('配置已保存') and value('port') == '/comfy'
        button('重置').last.click()
        assert port.input_value() == ''
        print('invalid port refused and reset clears invalid draft')
        port.fill('8304')
        button('保存并应用到合成台').click()
        page.wait_for_timeout(200)
        assert value('port') == '/comfy/port/8304'
        page.reload()
        port.wait_for()
        assert port.input_value() == '8304'
        print('port draft saved and reloaded as 8304')
        page.evaluate("window.fixtureDeny=true")
        port.fill('8305')
        button('保存并应用到合成台').click()
        page.wait_for_timeout(300)
        page.get_by_text('配置未保存，请检查浏览器存储空间或权限。', exact=True).first.wait_for()
        assert not msg('配置已保存') and value('port') == '/comfy/port/8304'
        assert port.input_value() == '8305'
        print('blocked storage preserves the draft, no false success')
        assert not posts and not errors
    except Exception:
        print('errors:',errors,'posts:',posts)
        print(page.locator('body').inner_text()[-850:])
        raise
    finally:
        ctx.close()


if __name__ == '__main__':
    exe = Path(os.environ.get('BROWSER_EXECUTABLE', 'C:/Program Files/Google/Chrome/Application/chrome.exe'))
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=str(exe) if exe.is_file() else None,
            args=['--disable-background-networking', '--disable-sync'])
        try:
            with ThreadingHTTPServer(('127.0.0.1', 0), StaticAssets) as server:
                worker = Thread(target=server.serve_forever, daemon=True)
                worker.start()
                try:
                    run(browser, 'http://127.0.0.1:' + str(server.server_port))
                finally:
                    server.shutdown()
                    worker.join()
        finally:
            browser.close()

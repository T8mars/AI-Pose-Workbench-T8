"""Playwright against an existing localhost studio. All assets are fixtures; vendor calls never leave Chromium."""
import hashlib
import json
import os
import re
import struct
import time
import zlib
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


@contextmanager
def local_studio():
    base = os.environ.get("PHOTO_STUDIO_URL", "").rstrip("/")
    if base:
        if not re.fullmatch(r"http://127\.0\.0\.1:\d+", base):
            raise ValueError("Only an isolated loopback server is supported")
        yield base
        return
    dist = ROOT / "dist"
    if not (dist / "index.html").is_file():
        raise FileNotFoundError("Build dist first, or pass PHOTO_STUDIO_URL=http://127.0.0.1:PORT")

    class Preview(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(dist), **kwargs)

        def do_GET(self):
            if urlsplit(self.path).path in ("/studio", "/history"):
                self.path = "/index.html"
            super().do_GET()

        def log_message(self, *args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), Preview) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()


ORIGIN = "https://www.zzai.app"
MEDIA = "https://media.seedance.nz/"
INIT = """
if (location.origin === %s && !localStorage.pose_atlas_api_config_v3) {
  localStorage.pose_atlas_api_config_v3 = JSON.stringify({
    activeProvider:'seedance', providers:{seedance:{apiKey:'photo-offline-fixture'}}
  })
  const entry = id => ({id,原图:'img/'+id+'.png',缩略图:'thumbs/'+id+'.png',检索:id})
  localStorage.pose_atlas_recipe_v3 = JSON.stringify({
    portrait:{...entry('fixture-face'),标题:'固定参考',发长:'中长发',发型名称:'标准基础款',分区:'正脸'},
    costume:{...entry('fixture-dress'),服装名称:'参考套装',分类:'日常',一级分类:'现实',标签:[],关键词:'',预览图:'img/fixture-dress.png'},
    pose:{...entry('fixture-pose'),姿势名称:'参考站姿',姿势编号:'FIX-01',分类:'站姿',角度:'正面',体系:'全身单人・标准系'},
    extraImages:[]
  })
}
// Chromium's request inspection can omit file bytes on multipart uploads. Fingerprint
// the actual FormData file (not a call counter), without changing the request body.
const send = window.fetch.bind(window)
window.fetch = async (url, init) => {
  if (url === '/api/proxy' && init?.body instanceof FormData) {
    const hash = await crypto.subtle.digest('SHA-256', await init.body.get('file').arrayBuffer())
    const headers = new Headers(init.headers)
    headers.set('x-test-pixels', Array.from(new Uint8Array(hash), x=>x.toString(16).padStart(2,'0')).join(''))
    init = {...init, headers}
  }
  return send(url, init)
}
"""


def fixture_png(label):
    """Generate a small deterministic raster unique to the original reference path."""
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    digest = hashlib.sha256(label.encode()).digest()
    header = struct.pack(">IIBBBBB", 32, 32, 8, 2, 0, 0, 0)
    raster = b"".join(b"\0" + digest * 3 for _ in range(32))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(raster)) + chunk(b"IEND", b""))


class Mock:
    def __init__(self, lost_reply=False):
        self.lost_reply = lost_reply
        self.release = 0
        self.posts = []
        self.uploads = []
        self.queries = []
        self.running = set()
        self.peak = 0
        self.errors = []

    def route(self, route):
        req = route.request
        if not req.url.startswith(BASE + "/"):
            route.abort()
            return
        path = urlsplit(req.url).path
        if path == "/api/proxy":
            self.proxy(route, req)
        elif path.startswith("/api/") or req.method != "GET":
            route.abort()
        elif path.startswith("/data/") and path.endswith(".json"):
            catalog = ROOT / "data" / Path(path).name
            if catalog.is_file():
                route.fulfill(path=str(catalog), content_type="application/json")
            else:
                route.fulfill(json=[])  # bundled offline catalog remains available
        elif re.search(r"\.(png|webp|jpe?g|avif)$", path, re.I):
            route.fulfill(body=fixture_png(path), content_type="image/png")
        else:
            route.continue_()

    def proxy(self, route, req):
        target = req.headers["x-target-url"]
        if target.startswith(MEDIA + "result-"):
            assert "authorization" not in req.headers
            route.fulfill(body=fixture_png(target), content_type="image/png")
            return
        assert req.headers["authorization"] == "Bearer photo-offline-fixture"
        if target == ORIGIN + "/v1/files/upload":
            fingerprint = req.headers["x-test-pixels"]
            self.uploads.append(fingerprint)
            route.fulfill(json={"url": MEDIA + fingerprint + ".png"})
            return
        endpoint = ORIGIN + "/v1/image/generations"
        if target == endpoint and req.method == "POST":
            payload = req.post_data_json
            assert len(payload["images"]) == 3 and payload["n"] == 1
            self.posts.append(payload)
            index = len(self.posts)
            self.running.add(index)
            self.peak = max(self.peak, len(self.running))
            if self.lost_reply and index == 2:
                route.fulfill(status=502, json={})
            else:
                route.fulfill(json={"task_id": "offline-" + str(index)})
            return
        assert req.method == "GET" and target.startswith(endpoint + "/offline-")
        index = int(target.rsplit("-", 1)[1])
        assert 0 < index <= len(self.posts)
        self.queries.append(index)
        if index > self.release:
            route.fulfill(json={"data": {"status": "IN_PROGRESS"}})
        else:
            self.running.discard(index)
            route.fulfill(json={"data": {"status": "SUCCESS", "result_url": MEDIA + f"result-{index}.png"}})

    def verify(self, numbers, peak):
        assert self.errors == [], self.errors
        assert len(self.posts) == len(numbers)
        assert len(self.uploads) == len(numbers) * 3
        assert self.peak == peak
        assert not self.running
        row_ids = []
        for post in self.posts:
            prompt = post["prompt"]
            assert "图1 图2 图3" in prompt and "[[ref:" not in prompt and "{{" not in prompt
            row_ids.append(int(re.search(r"SHOT (\d+)/", prompt).group(1)))
        assert (row_ids if peak == 1 else sorted(row_ids)) == numbers, row_ids
        faces, outfits, poses = zip(*(post["images"] for post in self.posts))
        face = hashlib.sha256(fixture_png("/img/fixture-face.png")).hexdigest()
        assert set(faces) == {MEDIA + face + ".png"}
        assert len(set(zip(outfits, poses))) == len(numbers)
        assert len(set(outfits)) > 1 and len(set(poses)) > 1
        return f"shots={row_ids}, posts={len(self.posts)}, peak={self.peak}, face=1, outfits={len(set(outfits))}, poses={len(set(poses))}"


def wait(page, condition):
    end = time.monotonic() + 20
    while time.monotonic() < end:
        if condition():
            return
        page.wait_for_timeout(75)
    raise AssertionError("Expected mock state not reached")


def button(page, name):
    return page.get_by_role("button", name=name, exact=isinstance(name, str))


def done(page, count):
    page.get_by_text("已完成 " + count, exact=True).wait_for()


def studio(page, count, serial):
    page.goto(BASE + "/studio")
    page.get_by_label("提示词编辑器", exact=True).fill("SHOT {{轮次}}/{{总轮数}} {{人像}} {{服装}} {{姿势}}")
    button(page, re.compile("写真导演")).first.click()
    button(page, "固定人像，随机搭配").click()
    page.get_by_label("计划轮数", exact=True).fill(str(count))
    page.get_by_label("顺序执行", exact=True).set_checked(serial)
    button(page, re.compile("^预览计划")).click()


def scenario(browser, mode):
    mock = Mock(lost_reply=mode in ("unknown", "discard"))
    ctx = browser.new_context(locale="zh-CN", viewport={"width": 1500, "height": 1050}, service_workers="block")
    init = INIT.replace("photo-offline-fixture", "") if mode == "missing-key" else INIT
    ctx.add_init_script(script=init % json.dumps(BASE))
    ctx.route("**/*", mock.route)
    page = ctx.new_page()
    page.set_default_timeout(18000)
    page.on("pageerror", lambda error: mock.errors.append(str(error)))
    page.on("dialog", lambda dialog: dialog.accept())
    try:
        parallel = mode in ("parallel", "missing-key")
        studio(page, 20 if parallel else 4 if mode == "serial" else 3, not parallel)
        if parallel:
            button(page, re.compile("^保存为待提交")).first.click()
            button(page, "确认暂存").click()
            button(page, "只选本批待提交（20）").wait_for()
            assert not mock.posts and not mock.uploads
            page.reload()
            button(page, "只选本批待提交（20）").click()
            assert not mock.posts and not mock.uploads
            page.get_by_text("本页已选 12 · 其他页或批次已选 8", exact=True).wait_for()
            button(page, "只提交选中的 20 项").evaluate("(button) => { button.click(); button.click() }")
            if mode == "missing-key":
                page.get_by_text("请先配置所选任务对应渠道的 API Key。", exact=True).first.wait_for()
                assert button(page, "只提交选中的 20 项").is_enabled()
                button(page, "下一页").first.click()
                page.get_by_text("本页已选 8 · 其他页或批次已选 12", exact=True).wait_for()
                assert page.get_by_label("选择任务 #20", exact=True).is_checked()
                # Create a second, serial batch without any credentials, then
                # switch back and forth with a pending selection on page two.
                studio(page, 3, True)
                button(page, re.compile("^保存为待提交")).first.click()
                button(page, "确认暂存").click()
                button(page, "按序提交剩余 3 张").wait_for()
                button(page, re.compile("^批次 1")).click()
                button(page, "下一页").first.click()
                shot = page.get_by_label("选择任务 #20", exact=True)
                shot.check()
                button(page, re.compile("^批次 2")).click()
                page.get_by_text("本页已选 0 · 其他页或批次已选 1", exact=True).wait_for()
                button(page, "取消选择").click()
                button(page, re.compile("^批次 1")).click()
                shot.wait_for()
                assert not shot.is_checked() and button(page, "只提交选中的 0 项").is_disabled()
                assert not mock.posts and not mock.uploads and not mock.errors
                print(mode, "20 still selected after failure, restored page 2, cleared across batches, 0 requests")
                return
            wait(page, lambda: len(set(mock.queries)) == 20)
            mock.release = 20
            done(page, "20/20")
            print(mode, mock.verify(list(range(1, 21)), 20))
        elif mode == "serial":
            button(page, re.compile("^提交所选")).click()
            button(page, "确认提交").click()
            wait(page, lambda: mock.queries)
            page.get_by_text(re.compile("已授权排队 3")).first.wait_for()
            assert not page.get_by_text("未选 3 项，本次不提交。", exact=True).count()
            button(page, "暂停新提交").click()
            button(page, "跳过这张").first.click()
            page.get_by_text("已跳过", exact=True).wait_for()
            mock.release = 1
            done(page, "1/4")
            button(page, "允许新提交").click()
            button(page, "按序提交剩余 2 张").wait_for()
            assert len(mock.posts) == 1
            button(page, "按序提交剩余 2 张").click()
            wait(page, lambda: 2 in mock.queries)
            page.reload()
            mock.release = 3
            done(page, "2/4")
            button(page, "按序提交剩余 1 张").wait_for()
            assert len(mock.posts) == 2
            button(page, "按序提交剩余 1 张").click()
            done(page, "3/4")
            print(mode, mock.verify([1, 3, 4], 1))
        elif mode in ("unknown", "discard"):
            mock.release = 3
            button(page, re.compile("^提交所选")).click()
            button(page, "确认提交").click()
            recovery = page.get_by_label("已确认的任务编号", exact=True)
            recovery.wait_for()
            assert len(mock.posts) == 2
            page.reload()
            if mode == "discard":
                recovery.wait_for()
                button(page, "放弃本地跟踪").click()
                button(page, "按序提交剩余 1 张").wait_for()
                assert len(mock.posts) == 2
                button(page, "按序提交剩余 1 张").click()
                done(page, "2/3")
                assert len(mock.posts) == 3 and not mock.errors
                assert "SHOT 3/3" in mock.posts[2]["prompt"]
                print(mode, "abandoned #2, resumed #3 only after confirmation, 3 posts")
                return
            recovery.fill("offline-2")
            button(page, "按编号恢复（只查询）").click()
            done(page, "2/3")
            button(page, "按序提交剩余 1 张").wait_for()
            assert len(mock.posts) == 2 and 2 in mock.queries
            button(page, "按序提交剩余 1 张").click()
            done(page, "3/3")
            print(mode, mock.verify([1, 2, 3], 1))
    except Exception:
        print(mode, "posts=", len(mock.posts), "uploads=", len(mock.uploads), "queries=", mock.queries, "errors=", mock.errors)
        print(page.locator("body").inner_text()[:2500])
        raise
    finally:
        ctx.close()


if __name__ == "__main__":
    executable = Path(os.environ.get("BROWSER_EXECUTABLE", "C:/Program Files/Google/Chrome/Application/chrome.exe"))
    with local_studio() as BASE, sync_playwright() as playwright:
        browser = playwright.chromium.launch(headless=True, executable_path=str(executable) if executable.is_file() else None,
                                             args=["--disable-background-networking", "--disable-sync"])
        try:
            for scenario_name in ("missing-key", "parallel", "serial", "unknown", "discard"):
                scenario(browser, scenario_name)
        finally:
            browser.close()

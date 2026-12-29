"""Offline Chromium interaction tests for the shared image viewer and comparison surfaces."""
import base64
import json
import os
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright
from browser_fixture import load_fixture_script

ROOT = Path(__file__).resolve().parents[1]
BROWSER = os.environ.get("BROWSER_EXECUTABLE", "C:/Program Files/Google/Chrome/Application/chrome.exe")
FIXTURE = r"""
const fs=require('node:fs')
const dep=require('node:module').createRequire(require.resolve('@tailwindcss/vite'))
const read=f=>fs.readFileSync('src/'+f,'utf8')
;(async()=>{
 const tw=await dep('@tailwindcss/node').compile(read('index.css').replaceAll(/^@import "(?!tailwindcss).*$/gm,''),{base:process.cwd(),onDependency(){}})
 const scan=new (dep('@tailwindcss/oxide').Scanner)({sources:[]})
 const classes=scan.scanFiles(['common/ImageViewer','common/ZoomViewport','common/ReferenceComparisonDialog','ui/button'].map(f=>({content:read('components/'+f+'.tsx'),extension:'tsx'})))
 const css=tw.build(classes)
 const contents=`
 import React,{useState,useEffect} from 'react'
 import {createRoot} from 'react-dom/client'
 import {ImageViewer} from './src/components/common/ImageViewer'
 import {ReferenceComparisonDialog} from './src/components/common/ReferenceComparisonDialog'
 function image(width,height){
   const canvas=document.createElement('canvas')
   canvas.width=width;canvas.height=height
   return canvas.toDataURL(width===960?'image/jpeg':'image/png')
 }
 const square=image(400,400),wide=image(960,160),tall=image(160,960)
 const a={id:'a',imageUrl:wide,provider:'gpt',model:'test',recipeSummary:'A',
    snapshot:{recipe:{extraImages:[{name:'竖向',id:'x',url:tall},{name:'方图',id:'y',url:square}]}}}
 const b={id:'b',imageUrl:tall,provider:'gpt',model:'test',recipeSummary:'B demo-key'}
 function Demo(){
   const [open,setOpen]=useState('')
   const [index,setIndex]=useState(0)
   useEffect(()=>{
     const arrow=(event)=>{ if(event.key==='ArrowRight')setIndex(i=>i+1) }
     if(open==='preview')window.addEventListener('keydown',arrow)
     return ()=>window.removeEventListener('keydown',arrow)
   },[open])
   return <>
    {['preview','compare','pair'].map(type=><button key={type} onClick={()=>setOpen(type)}>{type}</button>)}
    <ImageViewer title={'long_filename'.repeat(12)} imageUrl={index===2?'http://127.0.0.1/retry.webp?v=2':index%2?wide:square}
      alt={'Image'+index} open={open==='preview'} onOpenChange={()=>setOpen('')}/>
    <ReferenceComparisonDialog result={a} comparisonTarget={open==='pair'?b:undefined}
      open={open==='compare'||open==='pair'} onOpenChange={()=>setOpen('')}/>
   </>
 }
 createRoot(document.getElementById('root')).render(<Demo/>)
 `
 const result=await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},write:false,
  bundle:true,jsx:'automatic',tsconfig:'tsconfig.app.json',platform:'browser',minify:true,
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/^@\/store\/studioStore$/},()=>({namespace:'test',path:'stub'}))
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:"export const useStudio=()=>({privacyReady:true,safeMode:false,apiConfig:{providers:{gpt:{apiKey:'demo-key',baseUrl:'https://fixture.invalid'}}}})"}))
  }}]})
 process.stdout.write(JSON.stringify({js:result.outputFiles[0].text,css}))
})()
"""


def verify(page):
    page.set_default_timeout(3200)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda route: route.fulfill(body='<div id="root"></div>', content_type="text/html")
               if route.request.url == "http://127.0.0.1/demo" else route.abort())
    page.goto("http://127.0.0.1/demo")
    assets = json.loads(subprocess.check_output(["node", "-e", FIXTURE], cwd=ROOT))
    page.add_style_tag(content=assets["css"])
    load_fixture_script(page, assets["js"])
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    region = page.get_by_role("region").first
    dialog = page.get_by_role("dialog")
    zoom = dialog.locator('[aria-live="polite"]')
    def settle():
        page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    def burst(target, delta=-100, count=3, mode=0):
        target.evaluate("""(el,[delta,count,mode]) => {
            const rect = el.getBoundingClientRect()
            for(let i=0;i<count;i++)el.dispatchEvent(new WheelEvent('wheel',
              {deltaY:delta,deltaMode:mode,clientX:rect.x+rect.width/2,clientY:rect.y+rect.height/2,cancelable:true}))
          }""",[delta,count,mode])
        settle()
    page.set_viewport_size({"width":1000, "height":760})
    button("preview").click()
    region.wait_for()
    download = dialog.get_by_role("link", name="下载原图", exact=True)
    download.wait_for()
    settle()
    assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth")
    assert download.get_attribute("download") == "image.png"
    assert region.evaluate("el=>el===document.activeElement")
    page.keyboard.press("=")
    assert zoom.inner_text() == "125%"
    button("缩小图片").click()
    assert region.evaluate("el=>el===document.activeElement")
    for _ in range(10):
        button("放大图片").click()
    assert zoom.inner_text() == "800%" and button("放大图片").is_disabled()
    assert region.evaluate("el=>el===document.activeElement")
    page.keyboard.press("-")
    assert zoom.inner_text() == "640%"
    page.keyboard.press("Home")
    print("OK: direct keyboard focus and disabled min/max buttons return input to the image")
    burst(region,-1,1)
    assert zoom.inner_text() == "101%" and button("缩小图片").is_enabled()
    region.press("ArrowRight")
    assert region.get_attribute("aria-label").startswith("Image0")
    burst(region,1,1)
    assert zoom.inner_text() == "100%" and button("缩小图片").is_disabled()
    print("OK: tiny wheel deltas distinguish actual fit from zoomed gallery navigation")
    region.press("=")
    region.press("ArrowUp")
    settle()
    def center_pixel():
        region.locator("img").wait_for(state="visible")
        box = region.bounding_box()
        img = region.locator("img").bounding_box()
        return (box["y"] + box["height"]/2 - img["y"]) / img["height"]
    initial = center_pixel()
    assert initial < 0.49
    page.set_viewport_size({"width":820, "height":960})
    settle()
    assert zoom.inner_text() == "125%" and abs(center_pixel() - initial) < 0.002
    # At a narrower width that same y offset would uncover empty space. The
    # transformed image must stop at the top edge, not snap to the center.
    page.set_viewport_size({"width":720, "height":1000})
    settle()
    assert abs(region.locator("img").bounding_box()["y"] - region.bounding_box()["y"]) < 1
    assert zoom.inner_text() == "125%"
    region.press("0")
    page.set_viewport_size({"width":1000, "height":760})
    settle()
    print("OK: rotation preserves the zoom and source point under the viewport center")
    button("放大图片").click()
    page.keyboard.press("ArrowRight")
    settle()
    assert zoom.inner_text() == "125%" and region.get_attribute('aria-label').startswith("Image0")
    page.keyboard.press("0")
    region.press("ArrowRight")
    settle()
    assert region.get_attribute('aria-label').startswith("Image1")
    assert region.evaluate("el=>document.activeElement===el")
    download.wait_for()
    assert download.get_attribute("download") == "image.jpg"
    print("OK: switching from PNG to JPEG updates the original download extension")
    burst(region,-3,1,1)
    assert zoom.inner_text() == "110%"
    region.press("0")
    print("OK: long title, zoom controls pan before gallery navigation, focus retained, line wheel normalized")
    def pinch():
        box = region.bounding_box()
        x = box["x"] + box["width"] / 2
        y = box["y"] + box["height"] / 2
        session = page.context.new_cdp_session(page)
        def touch(event,distance):
            points = [{"id":i,"x":x+offset,"y":y} for i,offset in enumerate([-distance,distance])] if distance else []
            session.send("Input.dispatchTouchEvent", {"type":event,"touchPoints":points})
        touch("touchStart",40)
        touch("touchMove",60)
        touch("touchMove",80)
        touch("touchCancel",0)
        settle()
        assert zoom.inner_text()=="200%", zoom.inner_text()
        session.detach()
        region.press("Home")
        assert zoom.inner_text()=="100%"
    pinch()
    webp = base64.b64decode(page.evaluate("document.createElement('canvas').toDataURL('image/webp').split(',')[1]"))
    attempts = []
    def retry(route):
        attempts.append(1)
        if len(attempts) == 1:
            route.abort()
        else:
            route.fulfill(body=webp, content_type="image/webp")
    page.route("http://127.0.0.1/retry.webp*", retry)
    region.press("ArrowRight")
    button("重新加载图片").wait_for()
    assert not download.count() and button("放大图片").is_disabled()
    burst(region)
    assert zoom.inner_text() == "100%"
    button("重新加载图片").click()
    download.wait_for()
    assert len(attempts) == 2 and download.get_attribute("download") == "image.webp"
    assert region.evaluate("el=>el===document.activeElement")
    page.keyboard.press("=")
    assert zoom.inner_text() == "125%"
    page.keyboard.press("Escape")
    settle()
    assert button("preview").evaluate("el=>el===document.activeElement")
    print("OK: broken image cannot zoom or download; local retry restores controls, Esc returns focus")
    button("compare").click()
    region.wait_for()
    settle()
    burst(region)
    assert zoom.inner_text()=="182%"
    region.press("ArrowUp")
    region.press("ArrowLeft")
    settle()
    pan = dialog.locator("img").evaluate_all("els=>els.map(e=>e.style.transform)")
    assert "translate(0%, 5%)" in pan[0] and "translate(5%, 0%)" in pan[1], pan
    region.press("0")
    pinch()
    print("OK: both pinch surfaces, touch cancellation, wheel burst, opposite-aspect linked pan")
    button("滑杆").click()
    slider=page.get_by_role("slider")
    slider.press("Home")
    page.get_by_role("combobox").select_option(index=1)
    assert slider.input_value()=="50"
    slider.press("End")
    region.press("=")
    region.press("Home")
    assert slider.input_value()=="50" and zoom.inner_text()=="100%"
    page.keyboard.press("Escape")
    page.set_viewport_size({"width":640,"height":320})
    button("pair").click()
    region.wait_for()
    settle()
    assert "没有完整快照" in dialog.inner_text()
    assert 'demo-key' not in dialog.evaluate("el=>el.outerHTML")
    for pane in page.get_by_role("region").all():
        assert pane.evaluate("el=>el.clientHeight")>=140
    button("滑杆").click()
    settle()
    assert region.evaluate("el=>el.clientHeight")>=140
    slider.scroll_into_view_if_needed()
    assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth")
    page.keyboard.press("Escape")
    assert not errors, errors
    print("OK: slider switch and reset, short landscape side-by-side and slider panes, no page errors")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=BROWSER, args=["--disable-background-networking","--disable-sync"])
        try:
            verify(browser.new_page(locale="zh-CN", has_touch=True, service_workers="block"))
        finally:
            browser.close()

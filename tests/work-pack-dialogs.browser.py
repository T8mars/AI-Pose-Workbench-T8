"""Offline Chromium interaction tests for the shared work package dialogs and real PNG round trips."""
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
 const classes=scan.scanFiles(['history/WorkPackDialogs','ui/dialog','ui/button','ui/input'].map(f=>({content:read('components/'+f+'.tsx'),extension:'tsx'})))
 const css=tw.build(classes)
 const contents=`
 import React,{useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {ExportWorkPackButton,ImportWorkPackButton} from './src/components/history/WorkPackDialogs'
 import {parseWorkManifest} from './src/lib/workPack'
 import {readWorkPackZip} from './src/lib/workPackZip'
 function image(width){
   const canvas=document.createElement('canvas')
   canvas.width=width;canvas.height=30
   return canvas.toDataURL()
 }
 function item(id){
   return {id,provider:'gpt',model:'gpt-image-2.6-flare',prompt:'拍摄 '+id,createdAt:0,
      imageUrl:image(40),recipeSummary:'Demo',importedWork:{restricted:false,refs:[
       {slot:'extra',imageUrl:image(31)}, {slot:'extra',imageUrl:image(32)},
       {slot:'workflow',imageUrl:'https://unavailable.invalid/ref.png'}]}}
 }
 const downloads=window.downloads=[],imports=window.imports=[]
 HTMLAnchorElement.prototype.click=async function(){
    const bytes=new Uint8Array(await (await fetch(this.href)).arrayBuffer())
    window.bytes=bytes
    downloads.push(parseWorkManifest(readWorkPackZip(bytes)))
 }
 window.readMarks=async()=>({})
 window.holdMarks=()=>{window.readMarks=()=>new Promise(resolve=>window.resumeMarks=()=>{window.readMarks=async()=>({});resolve({})})}
 window.choose=(slow=false,invalid=false)=>{
    const bytes=invalid?new Uint8Array([1,2]):window.bytes
    const data=new DataTransfer(),file=new File([bytes],'work.zip',{type:'application/zip'})
    if(slow) file.arrayBuffer=()=>new Promise(resolve=>window.finishRead=()=>resolve(bytes.buffer))
    data.items.add(file)
    const el=document.querySelector('input[type=file]')
    el.files=data.files
    el.dispatchEvent(new Event('change',{bubbles:true}))
 }

 function Demo(){
   const [record,setRecord]=useState(()=>item('A'))
   window.swap=()=>setRecord(item('B'))
   window.studio={privacyReady:true,privacyMarks:{},apiConfig:{providers:{}},hydrated:true,safeMode:true,history:imports,
    importWork:async entry=>imports.push(entry)}
   return <><ExportWorkPackButton item={record}/><ImportWorkPackButton/></>
 }
 createRoot(document.getElementById('root')).render(<Demo/>)
 `
 const result=await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},write:false,
  bundle:true,jsx:'automatic',tsconfig:'tsconfig.app.json',platform:'browser',minify:true,
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/^@\/(store\/(studioStore|useManualPrivacy)|lib\/notifications)$/},()=>({namespace:'test',path:'stub'}))
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:"export const useStudio=()=>window.studio, readPrivacyMarks=()=>window.readMarks(), toast={success(){},error(){}}"}))
  }}]})
 process.stdout.write(JSON.stringify({js:result.outputFiles[0].text,css}))
})()
"""


def verify(page):
    page.set_default_timeout(3200)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    requests=[]
    page.on('request',lambda req:requests.append(req.url) if req.url.startswith('https:') else None)
    page.route("**/*", lambda route: route.fulfill(body='<div id="root"></div>', content_type="text/html")
               if route.request.url == "http://127.0.0.1/demo" else route.abort())
    page.goto("http://127.0.0.1/demo")
    assets = json.loads(subprocess.check_output(["node", "-e", FIXTURE], cwd=ROOT))
    page.add_style_tag(content=assets["css"])
    load_fixture_script(page, assets["js"])
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    dialog = page.get_by_role("dialog")
    checks = dialog.get_by_role("checkbox")
    exporter = button("导出作品资料包")
    importer = button("导入作品资料包")
    confirm = button("确认下载资料包")
    page.set_viewport_size({"width":340, "height":660})
    def wait():
        page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    wait()
    assert not errors, errors
    exporter.click()
    checks.first.wait_for()
    assert dialog.locator("img").count()==2
    assert checks.nth(2).is_disabled()
    dialog.get_by_role("checkbox",name="附加参考 #2").check()
    checks.last.check()
    page.evaluate("window.swap()")
    dialog.wait_for(state="hidden")
    exporter.click()
    assert checks.evaluate_all("xs=>xs.every(x=>!x.checked)")
    print("OK: disambiguated local previews only, changing work clears the reference and prompt selections")

    page.evaluate("window.holdMarks()")
    confirm.click()
    page.wait_for_function("!!window.resumeMarks")
    page.keyboard.press("Escape")
    dialog.wait_for(state="hidden")
    exporter.click()
    page.evaluate("window.resumeMarks()")
    wait()
    assert not page.evaluate("downloads.length")
    checks.nth(1).check()
    checks.last.check()
    confirm.click()
    page.wait_for_function("downloads.length===1")
    saved = page.evaluate("downloads[0]")
    assert saved["output"]["width"]==40 and [r["width"] for r in saved["refs"]]==[32]
    assert saved["prompt"]=="拍摄 B" and saved["model"]=="gpt-image-2.6-flare"
    assert not requests, requests
    print("OK: Escape cancels a delayed download; real PNG round trip includes only the second reference")

    importer.click()
    page.evaluate("window.choose(true)")
    page.wait_for_function("!!window.finishRead")
    page.keyboard.press("Escape")
    dialog.wait_for(state="hidden")
    importer.click()
    page.evaluate("window.finishRead()")
    wait()
    assert not dialog.get_by_role("img").count()
    page.evaluate("window.choose(true,true)")
    page.evaluate("window.choose()")
    dialog.get_by_role("img",name="待导入成片").wait_for()
    page.evaluate("window.finishRead()")
    wait()
    assert not dialog.get_by_role("alert").count()
    assert dialog.get_by_role("img",name="附加参考").evaluate("async img=>{await img.decode();return img.naturalWidth}") == 32
    accept=button("确认导入资料包")
    assert accept.is_disabled()
    checks.first.check()
    page.evaluate("window.choose(false,true)")
    dialog.get_by_role("alert").wait_for()
    assert not accept.count()
    page.evaluate("window.choose()")
    accept.wait_for()
    assert accept.is_disabled() and not checks.first.is_checked()
    assert page.evaluate("imports.length")==0
    checks.first.check()
    accept.click()
    dialog.wait_for(state="hidden")
    assert page.evaluate("imports.length")==1
    assert not errors and not requests, (errors,requests)
    print("OK: cancel and replace pending reads, no stale preview or error, same file reselected, fresh approval required")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=BROWSER, args=["--disable-background-networking","--disable-sync"])
        try:
            verify(browser.new_page(locale="zh-CN", has_touch=True))
        finally:
            browser.close()

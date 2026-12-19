"""Offline Chromium interaction tests for the shared personal migration with isolated IndexedDB."""
import json
import os
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BROWSER = os.environ.get("BROWSER_EXECUTABLE", "C:/Program Files/Google/Chrome/Application/chrome.exe")
FIXTURE = r"""
const fs=require('node:fs')
const dep=require('node:module').createRequire(require.resolve('@tailwindcss/vite'))
const read=f=>fs.readFileSync('src/'+f,'utf8')
;(async()=>{
 const tw=await dep('@tailwindcss/node').compile(read('index.css').replaceAll(/^@import "(?!tailwindcss).*$/gm,''),{base:process.cwd(),onDependency(){}})
 const scan=new (dep('@tailwindcss/oxide').Scanner)({sources:[]})
 const classes=scan.scanFiles(['gallery/PersonalBackupPanel','common/FormSection','ui/button','ui/input'].map(f=>({content:read('components/'+f+'.tsx'),extension:'tsx'})))
 const css=tw.build(classes)
 const contents=`
 import React,{useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
 import {PersonalBackupPanel} from './src/components/gallery/PersonalBackupPanel'
 import {buildPersonalZip,PERSONAL_KEYS,PERSONAL_CHANGED} from './src/lib/personalArchive'
 import {readPersonalData} from './src/lib/personalArchiveStorage'
 import {idbWrite} from './src/lib/idbStorage'
 import {customReference} from './src/lib/recipeImages'
 const client=new QueryClient()
 function image(id,label){
    const canvas=document.createElement('canvas')
    canvas.width=20;canvas.height=10
    return {...customReference('portrait',label,canvas.toDataURL(),20,10,100),id}
 }
 const a=image('a','甲'),b=image('b','乙'),c=image('c','丙')
 async function prepare(){
   await idbWrite(PERSONAL_KEYS.portrait,[a,b])
   const data={portrait:[c],costume:[],pose:[],drafts:[]}
   const {blob}=await buildPersonalZip(data,{portrait:new Set(['c']),costume:new Set(),pose:new Set(),drafts:new Set()})
   window.choose=(slow=false)=>{
      const transfer=new DataTransfer(),file=new File([blob],'work.zip',{type:'application/zip'})
      if(slow)file.arrayBuffer=()=>new Promise(resolve=>window.finishRead=()=>resolve(blob.arrayBuffer()))
      transfer.items.add(file)
      const el=document.querySelector('input[type=file]')
      el.files=transfer.files
      el.dispatchEvent(new Event('change',{bubbles:true}))
   }
   window.replace=async()=>{
      await idbWrite(PERSONAL_KEYS.portrait,[a])
      window.dispatchEvent(new Event(PERSONAL_CHANGED))
   }
   window.records=async()=>(await readPersonalData()).portrait.map(x=>x.id)
   window.failLateRead=()=>window.addEventListener(PERSONAL_CHANGED,()=>{
     const read=IDBObjectStore.prototype.get
     IDBObjectStore.prototype.get=function(key){
       IDBObjectStore.prototype.get=read
       throw new Error('deferred read failed')
     }
     window.fixReads=()=>{IDBObjectStore.prototype.get=read}
   },{once:true})
   createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><Demo/></QueryClientProvider>)
 }
 function Demo(){
   const [privacyMarks,set]=useState({})
   window.hide=()=>set({'asset:a':true})
   window.show=()=>set({})
   window.studio={privacyReady:true,privacyMarks}
   return <PersonalBackupPanel/>
 }
 prepare()
`
 const result=await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},write:false,
  bundle:true,jsx:'automatic',tsconfig:'tsconfig.app.json',platform:'browser',minify:true,
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/^@\/store\/studioStore$/},()=>({namespace:'test',path:'stub'}))
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:"export const useStudio=()=>window.studio"}))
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
    page.evaluate("source=>{const script=document.createElement('script');script.textContent=source;document.body.append(script)}",assets["js"])
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    face = page.locator("summary").first
    export = button("导出已选个人资料")
    confirm = button("确认导入个人资料")
    cancel = button("取消")
    def wait():
        page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    wait()
    assert not errors, errors
    page.get_by_text("自定义人像 (2)", exact=False).first.click()
    page.get_by_role("checkbox",name="甲",exact=True).check()
    assert export.is_enabled()
    page.evaluate("window.hide()")
    wait()
    assert '已选 0 项' in face.inner_text() and export.is_disabled()
    page.evaluate("window.show()")
    wait()
    assert not page.get_by_role("checkbox",name="甲",exact=True).is_checked()
    page.get_by_role("checkbox",name="乙",exact=True).check()
    page.evaluate("window.replace()")
    page.get_by_text("自定义人像 (1)",exact=False).first.wait_for()
    assert '已选 0 项' in face.inner_text() and export.is_disabled()
    print("OK: checked items removed from the library or made private no longer count, and stay unchecked")

    page.evaluate("window.choose(true)")
    page.wait_for_function("!!window.finishRead")
    cancel.click()
    assert not confirm.count()
    page.evaluate("window.choose()")
    confirm.wait_for()
    page.evaluate("window.finishRead()")
    wait()
    assert page.evaluate("window.records()")==['a']
    cancel.click()
    assert not confirm.count()
    page.evaluate("window.choose()")
    confirm.wait_for()
    print("OK: cancel a deferred archive read, reselect the same ZIP and preview without writing")
    page.evaluate("window.failLateRead()")
    confirm.click()
    page.get_by_text('已导入 1 项素材和 0 份草稿',exact=False).wait_for()
    wait()
    page.evaluate("window.fixReads()")
    assert page.evaluate("window.records()")==['a','c']
    assert not page.get_by_role('alert').count()
    assert '自定义人像 (2)' in face.inner_text()
    assert not errors and not requests, (errors,requests)
    print("OK: successful import remains visible after a failed follow-up read; 2 records in IndexedDB")


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=BROWSER, args=["--disable-background-networking","--disable-sync"])
        try:
            verify(browser.new_page(locale="zh-CN", has_touch=True))
        finally:
            browser.close()

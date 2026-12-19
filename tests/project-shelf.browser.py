"""Offline Chromium interaction tests for the shared project shelves with isolated IndexedDB."""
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
 const classes=scan.scanFiles(['history/ProjectShelfDialogs','ui/dialog','ui/button','ui/input'].map(f=>({content:read('components/'+f+'.tsx'),extension:'tsx'})))
 const css=tw.build(classes)
 const contents=`
 import React,{useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {ProjectShelfDialogs} from './src/components/history/ProjectShelfDialogs'
 import {createProject,attachProjectHistory,readProjectWork,readGallery,PROJECT_HISTORY_KEY} from './src/lib/projectStorage'
 import {idbWrite} from './src/lib/idbStorage'
 import {DEFAULT_API_CONFIG as apiConfig} from './src/store/studioConfig'
 import {uploadedReferences} from './src/lib/recipeImages'
 function item(id,width){
   const canvas=document.createElement('canvas')
   canvas.width=width;canvas.height=30
   const url=canvas.toDataURL()
   const {providers,...settings}=apiConfig
   return {id,provider:'pixai',model:providers.pixai.model,prompt:'阳光',createdAt:100+width,
      imageUrl:url,recipeSummary:'春夏 ＡＢＣ',snapshot:{
        recipe:uploadedReferences('测试',url,width,30,200),
        settings:{...settings,activeProvider:'pixai'},models:providers,prompt:'阳光'}}
 }
 async function prepare(){
   const history=[item('source1',41),item('source2',42)]
   await idbWrite(PROJECT_HISTORY_KEY,history)
   const first=await createProject('甲组',[])
   await createProject('乙组',[])
   for (const row of history) await attachProjectHistory(first,row.id,true,[])
   window.readGallery=readGallery
   window.restores=[]
   window.studio={privacyReady:true,privacyMarks:{},apiConfig,hydrated:true,safeMode:true,history,
    restoreProjectDraft:async(p,a)=>window.restores.push((await readProjectWork(p,a,true)).draft?.options.activeProvider)}
   createRoot(document.getElementById('root')).render(<Demo/>)
 }
 function Demo(){
   const [mode,setMode]=useState('add')
   return <>
    <button onClick={()=>setMode('shelf')}>Open</button>
    <button onClick={()=>setMode('add')}>Add</button>
    {mode && <ProjectShelfDialogs key={mode} request={{mode,historyId:'source1'}} onClose={()=>setMode('')}/>}
   </>
 }
 prepare()
`
 const result=await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},write:false,
  bundle:true,jsx:'automatic',tsconfig:'tsconfig.app.json',platform:'browser',minify:true,
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/^(@tanstack\/react-router|@\/(store\/studioStore|lib\/notifications)|\.\/WorkPackDialogs)$/},()=>({namespace:'test',path:'stub'}))
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:"export const useStudio=()=>window.studio, useNavigate=()=>async()=>{}, ExportWorkPackButton=()=>null, toast={success(){},error(){}}"}))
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
    dialog = page.get_by_role("dialog")
    name = page.get_by_label("项目名称", exact=True)
    project = page.get_by_label("选择项目", exact=True)
    create = button("新建项目")
    save = button("保存此成片")
    search = page.get_by_role("searchbox")
    picks = dialog.locator('button[aria-label^="查看项目选片："]')
    page.set_viewport_size({"width":350, "height":720})
    def wait():
        page.evaluate("() => new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
    wait()
    assert not errors, errors
    project.wait_for()
    assert button('成片已加入本机项目').is_disabled()
    assert page.evaluate('async()=> (await readGallery()).assets.length')==2
    name.fill('夏'*41)
    assert create.is_disabled() and name.get_attribute('aria-invalid')=='true'
    name.fill('甲组')
    create.click()
    dialog.get_by_role("alert").wait_for()
    name.fill('🌿'*40)
    assert create.is_enabled() and not dialog.get_by_role("alert").count()
    create.click()
    project.locator('option:checked').filter(has_text='🌿'*40).wait_for(state='attached')
    assert name.input_value()==''
    print('OK: rejects 41, clears stale duplicate error, allows a 40-code-point project name')
    project.select_option(label="甲组")
    assert button('成片已加入本机项目').is_disabled()
    project.select_option(label="乙组")
    save.click()
    dialog.wait_for(state="hidden")
    assert page.evaluate("async()=> (await readGallery()).projects.map(p=>p.picks.length)")==[2,1,0]
    assert page.evaluate("async()=> (await readGallery()).assets.length")==2
    print('OK: no duplicate add; new project can reuse the same local record')

    button('Open').click()
    picks.first.wait_for()
    search.fill('ａｂｃ')
    assert picks.count()==2
    first=button('查看项目选片：春夏 ABC #1')
    second=button('查看项目选片：春夏 ABC #2')
    first.click()
    image=dialog.locator("img")
    image.wait_for()
    assert image.evaluate("async img=>{await img.decode();return img.naturalWidth}")==42
    assert first.get_attribute('aria-pressed')=='true'
    second.click()
    page.wait_for_function("() => document.querySelector('[role=dialog] img')?.naturalWidth===41")
    assert second.get_attribute('aria-pressed')=='true'
    assert dialog.evaluate("el=>el.scrollWidth<=el.clientWidth")
    search.fill('＃２')
    assert picks.count()==1
    print('OK: full-width search returns both names, stable suffix selects the intended photo at 350px')

    button("恢复项目配方").click()
    button("取消").click()
    assert page.evaluate("restores.length")==0
    page.once('dialog',lambda d:d.dismiss())
    button("移出此项目").click()
    assert image.is_visible()
    page.once('dialog',lambda d:d.accept())
    button("移出此项目").click()
    image.wait_for(state="hidden")
    assert page.evaluate("async()=> (await readGallery()).assets.length")==2
    project.select_option(label="乙组")
    assert search.input_value()==''
    button("查看项目选片：春夏 ABC").click()
    button("恢复项目配方").click()
    button("确认恢复整套草稿").click()
    dialog.wait_for(state="hidden")
    assert page.evaluate("restores")==['pixai']
    assert not errors and not requests, (errors,requests)
    print('OK: cancel restore and removal; retained shared pick; PixAI draft handoff without generation')


if __name__ == "__main__":
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=BROWSER, args=["--disable-background-networking","--disable-sync"])
        try:
            verify(browser.new_page(locale="zh-CN", has_touch=True))
        finally:
            browser.close()

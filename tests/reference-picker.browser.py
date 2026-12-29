"""Offline component interactions with synthetic in-memory images and deferred library calls."""
import json
import os
from pathlib import Path
import subprocess
from playwright.sync_api import sync_playwright
from browser_fixture import load_fixture_script

ROOT = Path(__file__).resolve().parents[1]
BROWSER = os.environ.get("BROWSER_EXECUTABLE", "C:/Program Files/Google/Chrome/Application/chrome.exe")
# Bundle only a transient browser fixture. Nothing is emitted to the app or dist.
FIXTURE = r"""
const fs=require('node:fs')
const dep=require('node:module').createRequire(require.resolve('@tailwindcss/vite'))
const read=f=>fs.readFileSync('src/'+f,'utf8')
;(async()=>{
 const tw=await dep('@tailwindcss/node').compile(read('index.css').replaceAll(/^@import "(?!tailwindcss).*$/gm,''),{base:process.cwd(),onDependency(){}})
 const scan=new (dep('@tailwindcss/oxide').Scanner)({sources:[]})
 const classes=scan.scanFiles(['studio/ReferenceGalleryPicker','studio/PoseIdentityGuard','common/CustomReferenceLibrary','ui/dialog','ui/button','ui/input','ui/select'].map(f=>({content:read('components/'+f+'.tsx'),extension:'tsx'})))
 const css=tw.build(classes)
 const stub=`
 export const useStudio=()=>window.studio,toast={error(){},success(){}}
 export const useQueryClient=()=>({}),validateReferences=async()=>{}
 export const useQuery=({key})=>({data:window[key]})
 export const portraitsQuery={key:'persons'},costumesQuery={key:'outfits'},posesQuery={key:'poses'}
 export const isNsfwCostume=()=>false,isNsfwPose=()=>false,isT8Portrait=()=>false,isT8Pose=()=>false
 export const fanFullCostume=x=>new Promise(resolve=>window.finish=()=>resolve(x))
 export const FAN_COSTUME_CLAIM='',FAN_COSTUME_LABEL='本地包'
 export const ManualPrivacyTag=()=>null,ZoomViewport=()=>null
 `
 const contents=`
 import React,{useState} from 'react'
 import {createRoot} from 'react-dom/client'
 import {ReferenceGalleryPicker} from './src/components/studio/ReferenceGalleryPicker'
 import {PoseIdentityGuard} from './src/components/studio/PoseIdentityGuard'
 import {CustomReferenceGrid,CustomReferenceUpload} from './src/components/common/CustomReferenceLibrary'
 const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120
 const image=canvas.toDataURL()
 const face={id:'face',标题:'人像测试',发型名称:'人像测试',发长:'测试',检索:'face',缩略图:image,原图:image}
 const outfit={id:'fan',source:'fan',服装名称:'套装测试',分类:'测试',关键词:'',标签:[],缩略图:image,原图:image}
 const pose={id:'p',source:'upload',姿势名称:'动作测试',缩略图:image,原图:image}
 const local={ready:true,items:[]}
 window.persons=[face];window.outfits=[];window.poses={groups:[]}
 const logs=window.logs=[]
 function Demo(){
   const [slot,pick]=useState(null)
   const [p,setP]=useState(pose)
   window.replacePose=()=>setP({...pose,id:'p-new'})
   const [locked,setLocked]=useState(false)
   window.setLocked=setLocked
   window.studio={hydrated:true,recipe:{portrait:face,pose:p,costume:null},photoLocks:{pose:locked},privacyReady:true,privacyMarks:{},safeMode:false,
    customFaces:local,customCostumes:local,customPoses:local,fanCostumes:{ready:true,items:[outfit]},poseDepthMode:true,
    shortcuts:{data:{portrait:{starred:[]},costume:{starred:[]},pose:{starred:[]}}},
    referenceEdits:{apply:(_,patch)=>{logs.push(...Object.keys(patch));return true}},
    setPortrait:()=>logs.push('portrait'),setCostume:()=>logs.push('costume'),setPose:()=>logs.push('pose')}
   return <><ReferenceGalleryPicker openSlot={slot} onOpenSlot={pick} />
    <PoseIdentityGuard/>
    <CustomReferenceUpload label="上传测试" ready onOpen={()=>logs.push('open')} upload={async files=>{
      logs.push('review')
      return {fresh:files.length,sameName:0,within:0,existing:0,skipped:[],
        commit:async ({keepCopies,privateBatch})=>{
          logs.push([keepCopies,privateBatch]);return files.length
        }}
    }}/>
    <CustomReferenceGrid items={[p]} title="测试库" ready error="" itemName={x=>x.姿势名称} toggle={()=>logs.push('toggle')}
     remove={()=>new Promise(resolve=>window.removeDone=resolve)} onRemoved={()=>logs.push('removed')} />
   </>
 }
 createRoot(document.getElementById('root')).render(<Demo/>)
 `
 const result=await require('esbuild').build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents},write:false,
  bundle:true,jsx:'automatic',tsconfig:'tsconfig.app.json',platform:'browser',minify:true,
  define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(b){
   b.onResolve({filter:/^(@tanstack\/react-query|@\/(store\/studioStore|api\/gallery|lib\/(fanPackStorage|notifications|fanCostumePack|validateReferences)|components\/common\/(ManualPrivacyTag|ZoomViewport)))$/},()=>({namespace:'test',path:'stub'}))
   b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:stub}))
  }}]})
 process.stdout.write(JSON.stringify({js:result.outputFiles[0].text,css}))
})()
"""


def verify(browser, assets):
    page = browser.new_page(viewport={"width": 330, "height": 560}, locale="zh-CN")
    page.set_default_timeout(3500)
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.route("**/*", lambda r: r.fulfill(body='<div id="root"></div>', content_type='text/html')
               if r.request.url == "http://127.0.0.1/demo" else r.abort())
    page.goto("http://127.0.0.1/demo")
    page.add_style_tag(content=assets["css"])
    load_fixture_script(page, assets["js"])
    button = lambda name: page.get_by_role("button", name=name, exact=True)
    dialog = page.get_by_role("dialog")
    button("从图库选择").click()
    page.get_by_role("tab", name="人像").click()
    assert page.get_by_role("textbox",name="搜索图库").bounding_box()['width'] >= 100
    assert dialog.evaluate("el=>el.scrollWidth <= el.clientWidth")
    page.locator('button[title="人像测试"]').click()
    page.get_by_role("tab", name="服装").click()
    page.get_by_role("button", name="本地包").click()
    page.locator('button[title="套装测试"]').click()
    pending_blocked = button("完成选图").is_disabled()
    assert pending_blocked and button("完成并生成").count() == 0
    page.keyboard.press("Escape")
    dialog.wait_for(state="hidden")
    page.evaluate("window.finish()")
    page.evaluate("Promise.resolve()")
    print("duplicate / late calls", page.evaluate("logs"), "pending submit blocked", pending_blocked)
    assert page.evaluate("logs")==[]
    button("从图库选择").click()
    page.locator('button[title="套装测试"]').click()
    page.evaluate("window.finish()")
    page.locator('button[title="套装测试"][aria-pressed="true"]').wait_for()
    assert page.evaluate("logs")==[]
    button("完成选图").click()
    page.wait_for_function("logs.length===1")
    assert page.evaluate("logs.splice(0)") == ["costume"]
    dialog.wait_for(state="hidden")
    button("遮挡姿势图人脸").click()
    img = page.get_by_alt_text("待遮挡的姿势参考")
    img.wait_for()
    box = img.bounding_box()
    def drag(mouse):
        page.mouse.move(box['x']+20, box['y']+20)
        page.mouse.down(button=mouse)
        page.mouse.move(box['x']+90, box['y']+75)
        page.mouse.up(button=mouse)
    drag("right")
    rejected_right = button("使用遮挡副本").is_disabled()
    drag("left")
    assert button("使用遮挡副本").is_enabled()
    page.evaluate("window.replacePose()")
    page.wait_for_function("window.studio.recipe.pose.id==='p-new'")
    reset = not dialog.is_visible() or button("使用遮挡副本").is_disabled()
    print("right rejected", rejected_right, "pose change reset", reset)
    page.keyboard.press("Escape")
    dialog.wait_for(state="hidden")
    picker = page.locator('input[type=file]')
    picker.set_input_files([])
    before = page.evaluate("logs.slice()")
    sample = {"name":"local.png","mimeType":"image/png","buffer":b"fixture"}
    picker.set_input_files(sample)
    review = page.get_by_role("dialog", name="导入前核对")
    review.wait_for()
    assert page.evaluate("logs.slice()") == ["review"]
    button("取消").click()
    review.wait_for(state="hidden")
    assert page.evaluate("logs.slice()") == ["review"]
    for private in (True, False):
        picker.set_input_files(sample)  # The same image must be selectable again.
        review.wait_for()
        checkbox = review.get_by_role("checkbox", name="本批新记录标为私密")
        assert not checkbox.is_checked()
        if private:
            checkbox.check()
        assert page.evaluate("logs.at(-1)") == "review"
        button("确认导入 (1)").click()
        review.wait_for(state="hidden")
    assert page.evaluate("logs.slice()") == ["review", "review", [False, True], "open", "review", [False, False], "open"]
    button("预览 动作测试").click()
    page.evaluate("setLocked(true)")
    page.wait_for_function("window.studio.photoLocks.pose")
    assert button('删除素材').is_disabled()
    page.evaluate("setLocked(false)")
    page.wait_for_function("!window.studio.photoLocks.pose")
    page.once("dialog", lambda d:d.dismiss())
    button("删除素材").click()
    assert page.evaluate("typeof window.removeDone") == "undefined"
    page.once("dialog", lambda d:d.accept())
    button("删除素材").click()
    pending_delete = dialog.get_by_role('button',name='加入配方').is_disabled()
    page.evaluate("window.removeDone()")
    dialog.wait_for(state="hidden")
    print('pending delete blocks selection',pending_delete,'errors',errors)
    assert not before and pending_blocked and rejected_right and reset and pending_delete and not errors


if __name__ == "__main__":
    assets = json.loads(subprocess.check_output(["node", "-e", FIXTURE], cwd=ROOT))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=BROWSER if Path(BROWSER).is_file() else None,
                                     args=["--disable-background-networking","--disable-sync"])
        try:
            verify(browser, assets)
        finally:
            browser.close()

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { displayHistory, historyImageType, historyImageUsage, sameLegacyRecord, storeHistoryImage, ownedHistoryImage, durableHistoryMedia } from '../src/lib/historyMedia'
import { localWorkImage } from '../src/lib/workPack'
import { editableRasterHref } from '../src/lib/localInpaintBrowser'
import { normalizeSettings } from '../src/lib/runtimeHealth'
import { acquireThumbnail } from '../src/lib/previewCache'
import { workImageSize } from '../src/lib/workPackRaster'
import { jsonFootprint } from '../src/lib/projectGallery'
import type { GenerationHistoryItem } from '../src/types/gallery'

test('oversized history rasters request reduced decode dimensions without relaxing import checks',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'createImageBitmap')
  t.after(()=>{
    if(original) Object.defineProperty(globalThis,'createImageBitmap',original)
    else Reflect.deleteProperty(globalThis,'createImageBitmap')
  })
  const requests:ImageBitmapOptions[]=[]
  Object.defineProperty(globalThis,'createImageBitmap',{configurable:true,value:async (_:Blob,options:ImageBitmapOptions)=>{
    requests.push(options)
    // Only inspect the decode request; do not allocate a giant canvas for the test.
    throw Error('stop before decode')
  }})
  for(const [width,height] of [[10000,3000],[3000,10000],[6000,5000]]){
    const header=new Uint8Array(33)
    header.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82])
    const view=new DataView(header.buffer)
    view.setUint32(16,width);view.setUint32(20,height)
    const blob=new Blob([header],{type:'image/png'})
    await assert.rejects(workImageSize(blob),/超过限制/)
    const url=URL.createObjectURL(blob)
    try{
      await new Promise<void>(done=>{
        const release=acquireThumbnail(url,()=>{release();done()},blob)
      })
    }finally{URL.revokeObjectURL(url)}
  }
  assert.deepEqual(requests.map(x=>[x.resizeWidth,x.resizeHeight]),[[400,undefined],[undefined,580],[400,undefined]])
})

function fixture():GenerationHistoryItem {
  // This fixture only exercises storage and signature detection. Real JPEG
  // decoding and rendering are tested in renderer-memory.browser.cjs.
  const data=Buffer.alloc(270_001,95)
  data.set([137,80,78,71,13,10,26,10])
  const imageUrl='data:image/png;base64,'+data.toString('base64')
  return {id:'a',createdAt:42,imageUrl,provider:'seedance',model:'fixture',recipeSummary:'t8',
    prompt:imageUrl,importedWork:{restricted:false,refs:[{slot:'portrait',imageUrl}]}}
}

test('legacy storage: deduplicated original, repeated views, editable, private export, last-owner release',async t=>{
  t.after(()=>displayHistory([]))
  const a=fixture(),b={...a,id:'b'}
  const shared=new Map<string,Blob>()
  const first=await storeHistoryImage(a,shared)
  const second=await storeHistoryImage(b,shared)
  assert.equal(shared.size,1)
  assert.equal(first.prompt,a.imageUrl,'prompt content is never rewritten')
  assert.equal(first.imageUrl,first.importedWork?.refs[0].imageUrl)
  assert.match(first.imageUrl,/^t8-image:[0-9a-f]{64}$/)
  const media=first.mediaV1![first.imageUrl]
  assert.equal(jsonFootprint(media),270001)
  assert.equal(second.mediaV1![second.imageUrl],media)
  const visible=displayHistory([first,second])
  const url=visible[0].imageUrl
  assert.equal(visible[1].imageUrl,url)
  assert.equal(ownedHistoryImage(url),media)
  assert.equal(historyImageType(url),'image/png')
  assert.equal(localWorkImage(url),true)
  assert.equal(editableRasterHref(url),true)
  assert.equal(editableRasterHref('blob:http://localhost/unregistered'),false)
  assert.equal(localWorkImage('blob:http://localhost/unregistered'),false)
  assert.equal(visible[0].importedWork?.refs[0].imageUrl,url)
  assert.deepEqual(historyImageUsage(),{count:1,bytes:270001})
  assert.equal((await storeHistoryImage(visible[0])).imageUrl,first.imageUrl)
  const response=await fetch(url)
  assert.equal(Buffer.from(await response.arrayBuffer()).toString('base64'),a.imageUrl.split(',')[1])
  assert.equal(displayHistory([second])[0].imageUrl,url)
  displayHistory([])
  assert.equal(ownedHistoryImage(url),undefined)
  assert.deepEqual(historyImageUsage(),{count:0,bytes:0})
  await assert.rejects(fetch(url))
})

test('moving a photo back into editor or project yields self-contained, byte-identical data',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'FileReader')
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'FileReader',original)
    else Reflect.deleteProperty(globalThis,'FileReader')
    displayHistory([])
  })
  Object.defineProperty(globalThis,'FileReader',{configurable:true,value:class{
    result='';onload?:()=>void
    async readAsDataURL(file:Blob){
      this.result='data:'+file.type+';base64,'+Buffer.from(await file.arrayBuffer()).toString('base64')
      this.onload?.()
    }
  }})
  const row=fixture()
  const raw=await storeHistoryImage(row)
  const [display]=displayHistory([raw])
  assert.deepEqual(await durableHistoryMedia(raw),row)
  assert.deepEqual(await durableHistoryMedia(display),row)
  const recipe={portrait:null,costume:null,pose:null,extraImages:[{id:'r',name:'portrait',url:display.imageUrl}]}
  const saved=await durableHistoryMedia(recipe)
  displayHistory([])
  assert.equal(saved.extraImages[0].url,row.imageUrl)
  assert(!JSON.stringify(saved).includes('blob:'))
})

test('legacy compare-before-write rejects concurrent changes without serializing image payloads',async()=>{
  const row=fixture(),same=structuredClone(row)
  assert(sameLegacyRecord(row,same))
  assert(!sameLegacyRecord(row,{...same,retained:true}))
  assert(!sameLegacyRecord(row,{...same,importedWork:{restricted:false,refs:[]}}))
  assert(!sameLegacyRecord(row,{...same,prompt:''}))
  for(const imageUrl of ['data:image/svg+xml;base64,'+'A'.repeat(50000),'https://example.invalid/a.png','data:image/png;base64,'+'A'.repeat(65536),'data:image/png;base64,not-valid']){
    const record={...row,importedWork:undefined,imageUrl}
    assert.equal(await storeHistoryImage(record),record)
  }
})

test('preview budget is bounded and invalid local preferences fail to safe defaults',()=>{
  assert.deepEqual(normalizeSettings(null),{low:false,budget:128,autoTrim:true})
  assert.equal(normalizeSettings({budget:99999999}).budget,128)
  assert.equal(normalizeSettings({budget:0}).budget,128)
  assert.deepEqual(normalizeSettings({budget:32,low:true,autoTrim:false}),{budget:32,low:true,autoTrim:false})
})

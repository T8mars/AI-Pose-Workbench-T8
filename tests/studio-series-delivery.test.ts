import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID, createHash } from 'node:crypto'
import { createPhotoBatch } from '../src/lib/seedanceBatch'
import { snapshotGeneration } from '../src/lib/generationSnapshot'
import { DEFAULT_API_CONFIG } from '../src/store/studioConfig'
import { defaultArt } from '../src/lib/photoArt'
import { defaultFilters } from '../src/lib/photoPools'
import { shootSignature, addReceipt } from '../src/lib/shootProgress'
import { shootLinks, joinedHistory, trialResults } from '../src/lib/shootLinks'
import { seriesStatus, type PlanCheck } from '../src/lib/seriesStatus'
import { historyDelivery, type PassedFile } from '../src/lib/passedPhotos'
import { historyRounds } from '../src/lib/surveyRounds'
import { changedPrivacy } from '../src/lib/manualPrivacy'
import { reviewKey, type RepairPoint, type Review } from '../src/lib/photoSurvey'
import { rasterFit } from '../src/lib/workPackRaster'
import { readBook, codes, resolveReply, sampleReply, verifiedPicks, matchingFiles, SHELF_LIFE } from '../src/lib/shareCopies'
import { relayPoints, surveyStamp } from '../src/lib/repairRelay'
import type { ApiConfig, GenerationHistoryItem as Photo } from '../src/types/gallery'

const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const cfg:ApiConfig={...DEFAULT_API_CONFIG,activeProvider:'runninghub-cn'}
const recipe={portrait:null,costume:null,pose:null,extraImages:[]}

async function shoot(rounds=4,first=2){
  const opts={rounds,copies:2,serial:false,mode:'distinct',start:'pool',repeat:false,seed:7,
    filters:defaultFilters(),lens:{angle:'正面',full:true,real:false,depth:false},art:defaultArt()} as const
  const signature=shootSignature(cfg,opts,null,Array.from({length:rounds},(_,i)=>({recipe,note:'R'+i,selected:true})))
  const part=async(start:number,n:number,revision:number)=>createPhotoBatch({
    serial:false,hold:true,title:'fixture',shoot:{planId:'album',rounds,signature,revision,copies:2},
    rows:Array.from({length:n*2},(_,i)=>({label:'',prompt:'test',recipe,exposure:{round:start+Math.floor(i/2),copy:i%2+1}})),
  },(r,p)=>snapshotGeneration(r,cfg,p))
  const a=await part(1,first,0),b=await part(first+1,rounds-first,1)
  const batches=[a,b]
  const history=batches.flatMap(batch=>{
    batch.folder={token:randomUUID(),folder:'local'}
    return batch.items.map((job,i)=>{
      job.resultId=job.id;job.status='done';job.disk='saved'
      return {id:job.id,batchId:batch.id,createdAt:i+100,snapshot:batch.snapshot,imageUrl:png} as Photo
    })
  })
  const ledger=addReceipt(addReceipt(undefined,a),b)!
  return {a,b,history,batches,ledger}
}

test('4+16 rounds with two copies: reconstruct by receipts, never completion order or filename',async()=>{
  const {a,b,history,batches,ledger}=await shoot(20,4)
  const marks=Object.fromEntries(history.map(item=>[reviewKey(item),{issues:[],pass:true}]))
  const back=[...history].reverse()
  const rounds=historyRounds(back,[b,a],{},ledger)
  assert.equal(rounds.length,20)
  assert.deepEqual(rounds.flatMap(row=>row.slots),history)
  assert.equal(historyRounds(back,batches,{}).length,0)
  assert.equal(historyRounds(history.slice(0,8),batches,{}).length,4)
  const exportable=historyDelivery(back,{},marks,batches,false,ledger)
  assert.deepEqual(exportable.files.map(f=>f.stem).sort(),history.map((_,i)=>
    'R'+String(1+Math.floor(i/2)).padStart(3,'0')+'-0'+(1+i%2)))
  const resident=seriesStatus('album',[b],ledger,back,{})!
  assert.equal(resident.archived,8)
  assert.equal(resident.photos.length,32)
  assert.equal(resident.all,40)
})

test('wrong batch, duplicate identity, shifted exposure, duplicate round, missing or contradictory ledger: no unsafe join',async()=>{
  const {a,b,history,batches,ledger}=await shoot()
  const run=()=>shootLinks('album',batches,ledger)
  assert.equal(run()?.size,8)
  assert.equal(shootLinks('album',batches,undefined),undefined)
  assert.equal(shootLinks('album',[a,b,b],ledger),undefined)
  assert.equal(shootLinks('album',batches,{...ledger,other:{...ledger.album,planId:'other'}}),undefined)
  assert.equal(joinedHistory([history[0],history[0]],batches,ledger),undefined)
  assert.equal(joinedHistory([{...history[0],batchId:b.id}],batches,ledger),undefined)
  const originally=b.items[0].id
  b.items[0].id=a.items[0].id
  assert.equal(run(),undefined)
  b.items[0].id=originally
  b.items.reverse()
  assert.equal(run(),undefined)
  b.items.reverse()
  b.director!.shoot!.revision=0
  assert.equal(run(),undefined)
  b.director!.shoot!.revision=1
  assert.equal(run()?.size,8)
  ledger.album.receipts[1].rounds[0]=1
  assert.equal(run(),undefined)
  assert.equal(historyRounds(history.slice(0,4),batches,{},ledger).length,0)
})

test('privacy and stale folder checks do not turn queue receipts into current proof',async()=>{
  const {a,b,history,batches,ledger}=await shoot()
  const status=seriesStatus('album',batches,ledger,history,{})!
  assert.deepEqual([status.done,status.saved,status.checked,status.photos.length],[8,8,undefined,8])
  const scan:PlanCheck={id:status.id,scans:new Map(),failed:new Set([b.id])}
  scan.scans.set(a.id,a.items.map((job,i)=>({id:job.id,position:i+1,available:true,inHistory:true,retained:false,
    reason:i===1?'changed':i===2?'receipt':i===3?'missing':undefined,
    proof:i===0?{id:job.id,...job.exposure!,ext:'png',sha:'1'.repeat(64),size:68}:undefined})))
  const checked=seriesStatus('album',batches,ledger,history,{},scan)!
  assert.equal(checked.checked,1)
  assert.deepEqual(checked.issues.map(i=>i.issue),['文件与凭证不符','缺少文件凭证','目录文件缺失',...Array(4).fill('核对失败')])
  const marks=changedPrivacy(changedPrivacy({},'result',history[0].id,true),'job',history[1].id,true)
  const hidden=seriesStatus('album',batches,ledger,history.slice(1),marks,scan)!
  assert.equal(hidden.checked,undefined)
  assert.equal(hidden.saved,6)
  assert.equal(hidden.photos.length,6)
  assert.ok(hidden.issues.length===2&&hidden.issues.every(row=>row.issue==='已隐藏'&&!row.target))
  assert.equal(historyDelivery(history,marks,{},batches,true,ledger).files.length,6)
})

test('trial slots remain tied to A/B/C/D, including pending, missing, private and late copies',async()=>{
  const {a,history,batches,ledger}=await shoot()
  const links=shootLinks('album',batches,ledger)
  a.items[0].status='failed'
  a.items[2].status='queued'
  const marks=changedPrivacy({},'result',history[3].id,true)
  const result=trialResults(links,[...history.slice(2).reverse(),history[7]],marks,true)
  assert.deepEqual(result.map(cell=>cell.map(r=>r.label)),[
    ['生成失败','本机无可用原图'],['已入队','已隐藏'],['已出图','已出图'],['已出图','本机无可用原图']])
  assert.deepEqual(result.flat().filter(r=>r.url).map(r=>r.copy),[1,2,1])
  assert.equal(trialResults(undefined,history,{},true).flat().length,0)
})

const hex=(s:string)=>createHash('sha256').update(s).digest('hex')
const keys=['rose','dawn','mint']
const sheet={id:'S-012345ABCD',created:Date.now(),rows:keys.map(k=>({key:hex(k),digest:hex(k)}))}
const files:PassedFile[]=keys.map(key=>({key,stem:key,size:4,read:async()=>new Blob([key])}))

test('client picks: normalize full-width; never guess a sheet, duplicate, expired or invalid selection',()=>{
  const {id,created}=sheet
  assert.deepEqual(codes(id+'：Ｃ０３、c01',sheet),{indices:[0,2],reordered:true})
  for(const input of ['','C04','C00','C1','C02 c02','S-ABCDEF0123 C01',id,'C01 xxx','00']){
    assert.throws(()=>codes(input,sheet))
  }
  assert.deepEqual(readBook([sheet,sheet]),[])
  assert.deepEqual(readBook([{...sheet,rows:[sheet.rows[0],sheet.rows[0]]}]),[])
  assert.deepEqual(readBook([sheet],created-1),[])
  assert.equal(readBook([sheet],created+SHELF_LIFE-1).length,1)
  assert.throws(()=>codes('C01',sheet,created+SHELF_LIFE))
})

test('customer reply with page 2 selects only 14 and 19; no guessing, upscaling or ambiguous fallback',()=>{
  const pages=[0,1].map(n=>({id:'S-ABC000000'+n,created:Date.now(),rows:Array.from({length:12},(_,i)=>({key:hex('pic'+(n*12+i+1)),digest:hex('data'+(n*12+i+1))}))}))
  assert.equal(resolveReply('C02 C07',pages),null)
  const match=resolveReply(sampleReply(pages[1]),pages,pages[0].id)!
  assert.equal(match.sheet.id,pages[1].id)
  assert.deepEqual(match.indices.map(i=>match.sheet.rows[i].key),[hex('pic14'),hex('pic19')])
  assert.deepEqual(resolveReply('C02 C07',pages,pages[0].id)?.indices,[1,6])
  assert.deepEqual(resolveReply(pages[1].id+'：Ｃ０７、c02',pages)?.indices,[1,6])
  for(const bad of ['C02 C02','C01 x','S-1234567890 C02','S-0 C07',pages[0].id+' '+pages[1].id+' C02'])assert.throws(()=>resolveReply(bad,pages))
  assert.throws(()=>resolveReply('C01',pages,'',Date.now()+SHELF_LIFE))
  assert.deepEqual(rasterFit(228,300,2048),{width:228,height:300})
  assert.deepEqual(rasterFit(4096,3200,2048),{width:2048,height:1600})
  assert.deepEqual(rasterFit(1000,4000,2048),{width:512,height:2048})
})

test('client picks rebind after reorder and fail closed for missing, same-size replacement or invalidated access',async()=>{
  const sorted=await matchingFiles([...files].reverse(),sheet)
  assert.deepEqual(sorted,files)
  const picks=verifiedPicks(sheet,sorted,[0,2])
  assert.equal(await (await picks[1].read()).text(),'mint')
  await assert.rejects(picks[0].read(()=>false))
  await assert.rejects(matchingFiles(files.slice(1),sheet))
  await assert.rejects(matchingFiles([...files,files[0]],sheet))
  await assert.rejects(verifiedPicks(sheet,[...files].reverse(),[0])[0].read())
  await assert.rejects(verifiedPicks(sheet,[{...files[0],read:async()=>new Blob(['blue'])}],[0])[0].read())
  assert.throws(()=>verifiedPicks(sheet,files,[1,1]))
})

test('repair relay: remaining points only, no stale selection, no ambiguous or passed parent',()=>{
  const parent={id:'first',createdAt:1,imageUrl:png} as Photo
  const point=(kind:RepairPoint['kind'],x:number,done=false)=>({kind,box:{x,y:0.1,width:0.1,height:0.1},done})
  const hand=point('hand',0.1),shoe=point('shoe',0.3),face=point('face',0.5,true)
  const review:Review={issues:[],points:[hand,shoe,face],active:0}
  const stamp=surveyStamp(parent,review)!
  assert.ok(stamp)
  assert.deepEqual(relayPoints(parent,review,stamp),[shoe])
  assert.equal(surveyStamp(parent,{...review,points:[hand,face]}),undefined)
  assert.throws(()=>relayPoints({...parent,id:'elsewhere'},review,stamp))
  assert.throws(()=>relayPoints(parent,{...review,points:[shoe,hand]},stamp))
  assert.throws(()=>relayPoints(parent,{...review,points:[hand,hand]},stamp))
  assert.throws(()=>relayPoints(parent,{...review,pass:true},stamp))
})

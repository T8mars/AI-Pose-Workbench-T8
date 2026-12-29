import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { UPDATE_REPO, displayBytes, volumeNotice, validateDelivery, inspectVolumes,
  downloadDescription, runStartupUpdate, portableAssetName, verifyManifest } from '../electron/update.mjs'
import { releaseDelivery } from '../scripts/volume-manifest.mjs'

const version = '2.5.4'
const currentVersion = '2.5.3'
const {privateKey, publicKey} = generateKeyPairSync('ed25519')
const digest = b=>createHash('sha256').update(b).digest('hex')
const asset = portableAssetName(version)
const parts = Array.from({length:7},(_,i)=>Buffer.alloc(1024*3+i,i))
const final = Buffer.from('MZ synthetic complete offline application - do not run')
const archive = Buffer.concat(parts)
const bridge = Buffer.alloc(39936,66)
const delivery = {
  kind:'split-v1', exeBytes:final.length, exeSha:digest(final),
  archiveBytes:archive.length, archiveSha:digest(archive), parts:parts.map(b=>({bytes:b.length,sha256:digest(b)})),
}
const manifest = {schema:1,version,platform:'win32',arch:'x64',repository:UPDATE_REPO,asset,size:bridge.length,
  sha256:digest(bridge),notes:'这是一条更新日志。',delivery}
const content = Buffer.from(JSON.stringify(manifest))
const signature = Buffer.from(sign(null,content,privateKey).toString('base64'))
const update = verifyManifest(content,signature,publicKey,version)
async function env(t) {
  const directory=await mkdtemp(join(tmpdir(),'offline-split-'))
  t.after(()=>rm(directory,{recursive:true,force:true}))
  const cacheRoot=join(directory,'cache')
  const cache=join(cacheRoot,'v'+version)
  const output=join(cache,asset)
  const events = []
  const fetcher = async url=>{
    if (url.endsWith('/latest')) return Response.json({tag_name:'v'+version})
    if (url.endsWith('.json')) return new Response(content)
    if (url.endsWith('.sig')) return new Response(signature)
    assert.ok(url.endsWith('/'+asset))
    events.push('bootstrap')
    return new Response(bridge)
  }
  const opts={fetcher,publicKey,currentVersion,directory,cacheRoot,confirm:()=>true,
    onStatus:stage=>events.push(stage),
    prepareVolumes:async(file,plan)=>{
      assert.deepEqual(await readFile(file),bridge)
      assert.equal(plan.path,output)
      await mkdir(cache,{recursive:true})
      await writeFile(output,final)
    },
    offerRestart:()=>true,
    restart:async path=>{
      assert.equal(path,output)
      assert.deepEqual(await readFile(path),final)
      events.push('restart')
    }}
  return {opts,events,cacheRoot,cache,directory,output}
}

test('split manifest remains schema 1, front-loads the real size and rejects misleading descriptors',async t=>{
  const {directory} = await env(t)
  const d = {bridgeProtocol:2,version,archive:update.delivery.archive.name,exe:asset,...delivery,
    parts:delivery.parts.map((p,i)=>({...p,name:update.delivery.parts[i].name}))}
  const raw=Buffer.from(JSON.stringify(d))
  const file=join(directory,'volume-descriptor.json')
  await writeFile(file,raw)
  const embedded=Buffer.from(bridge)
  raw.copy(embedded)
  await writeFile(join(directory,asset),embedded)
  const signed=await releaseDelivery(directory,version,'notes')
  assert.deepEqual(signed.delivery,delivery)
  assert.equal(signed.notes,volumeNotice(bridge.length,update.delivery)+'\n\nnotes')
  assert.match(signed.notes,/39 KiB.*7 卷/)
  assert.equal(displayBytes(881056096),'840.24 MiB')
  await writeFile(file,JSON.stringify({...d,exeBytes:11}))
  await assert.rejects(releaseDelivery(directory,version,'notes'),/embedded/)
  assert.throws(()=>validateDelivery({...delivery,archiveBytes:10},version))
  assert.throws(()=>validateDelivery({...delivery,exeSha:'bad'},version))
  assert.throws(()=>verifyManifest(Buffer.from(JSON.stringify({...manifest,delivery:null})),signature,publicKey,version))
})
test('7 missing, 6 verified, last volume, cached final: count only verified bytes and never touch gallery files',async t=>{
  const {directory,cacheRoot,cache,output}=await env(t)
  const read=()=>inspectVolumes(update,directory,cacheRoot)
  let plan=await read()
  assert.equal(plan.remaining,archive.length)
  assert.equal(plan.scratch,2*archive.length+final.length)
  assert.equal(plan.verified,0)
  assert.equal(plan.ready,false)
  assert.match(downloadDescription(update,plan),/引导器 39 KiB/)
  assert.deepEqual(await readdir(directory),[])
  await mkdir(cache,{recursive:true})
  await writeFile(join(cache,'personal.webp'),'not-an-update')
  for(let i=0;i<6;i++) await writeFile(join(i%2?cache:directory,update.delivery.parts[i].name),parts[i])
  await writeFile(join(directory,asset),bridge)
  plan=await read()
  assert.equal(plan.bootstrap,0)
  assert.equal(plan.verified,6)
  assert.equal(plan.remaining,parts[6].length)
  assert.equal(plan.scratch,plan.remaining+archive.length+final.length)
  const last=join(cache,update.delivery.parts[6].name)
  await writeFile(last,Buffer.alloc(parts[6].length,8))
  await assert.rejects(read(),/007/)
  assert.equal((await readFile(last))[0],8)
  await writeFile(last,parts[6])
  assert.equal((await read()).remaining,0)
  await writeFile(output,final)
  assert.equal((await read()).ready,true)
  assert.equal((await read()).scratch,0)
  assert.equal(await readFile(join(cache,'personal.webp'),'utf8'),'not-an-update')
})
test('stage while old process is running; cached launch offered with zero downloads; never restart the bootstrap',async t=>{
  const {opts,events}=await env(t)
  assert.equal(await runStartupUpdate({...opts,confirm:()=>false}),'declined')
  assert.deepEqual(events,[])
  assert.equal(await runStartupUpdate({...opts,offerRestart:()=>false}),'saved')
  assert.deepEqual(events,['downloading','bootstrap','preparing','ready'])
  events.length=0
  assert.equal(await runStartupUpdate({...opts,confirm:()=>assert.fail('already cached'),prepareRestart:()=>false}),'saved')
  assert.deepEqual(events,['ready'])
  assert.equal(await runStartupUpdate(opts),'restarting')
  assert.deepEqual(events,['ready','ready','restart'])
})
test('cancelled preparation, missing output or modification before relaunch cannot trigger a restart',async t=>{
  const {opts,events,output}=await env(t)
  assert.equal(await runStartupUpdate({...opts,prepareVolumes:()=>false}),'cancelled')
  await assert.rejects(runStartupUpdate({...opts,prepareVolumes:()=>true}),/重组/)
  let released=false
  await assert.rejects(runStartupUpdate({...opts,prepareRestart:async()=>{
    await writeFile(output,Buffer.alloc(final.length))
    return ()=>{released=true}
  }}),/变动/)
  assert.equal(released,true)
  assert.equal(events.includes('restart'),false)
  await assert.rejects(runStartupUpdate(opts),/同名/)
})

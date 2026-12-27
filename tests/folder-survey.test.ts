import assert from 'node:assert/strict'
import test from 'node:test'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { unzipSync } from 'fflate'
import { createBatchOutputStore } from '../electron/batch-output.mjs'
import { folderKey, type BatchOutput, type OutputProof } from '../src/lib/batchDisk'
import { chooseFolderCopy, decideFolder, folderSlots, hasPassed, joinFolderProofs, readFolderPhoto, readFolderMarks, sameFile, scanFolder } from '../src/lib/folderSurvey'
import { applyRoundChoice,historyRounds } from '../src/lib/surveyRounds'
import { historyDelivery,historyPassed, passedVolumes, passedZip } from '../src/lib/passedPhotos'
import { reviewKey, type Reviews } from '../src/lib/photoSurvey'
import type { SeedanceBatch } from '../src/lib/seedanceBatch'
import type { GenerationHistoryItem } from '../src/types/gallery'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const data = Buffer.from(png.split(',')[1], 'base64')
const make = (rounds = [2,5,9], copies = 2) => ({
  id: randomUUID(), folder: { token: randomUUID() }, snapshot: { recipe: { portrait: null, costume: null, pose: null } },
  items: rounds.flatMap(round => Array.from({ length: copies }, (_,i) => {
    const id = randomUUID()
    return { id, resultId:id, status:'done', exposure:{ round, copy:i+1 }, disk:'saved' }
  })),
}) as SeedanceBatch
const shots = (batch: SeedanceBatch) => batch.items.map((job,i) => ({
  id: job.id, batchId: batch.id, createdAt: i+1, imageUrl: png, snapshot: batch.snapshot,
})) as GenerationHistoryItem[]

test('folders are capability bound after restart; preview, swapped round/copy, replaced file, deletion and moved folder', async t => {
  const root = await mkdtemp(join(tmpdir(), 't8-folder-proof-'))
  t.after(() => rm(root, { force:true, recursive:true }))
  const batch = make()
  const profile = join(root, 'profile')
  let store = createBatchOutputStore(profile)
  batch.folder = await store.choose(root, { batchId: batch.id, items: batch.items.map(row => ({id:row.id,...row.exposure})) })
  const key = folderKey(batch)
  const dir = await store.directory(key)
  for (const job of batch.items) {
    const { handle } = await store.stage({ ...key, id: job.id, data })
    await store.publish(handle)
  }
  await store.dispose()
  store = createBatchOutputStore(profile, (bytes: Buffer) => bytes)
  const bridge = store as unknown as BatchOutput
  const slots = folderSlots(batch, shots(batch).slice(1), {})
  const rows = await scanFolder(batch, slots, bridge)
  assert.equal(rows.filter(row => row.proof).length, 6)
  assert.equal(rows.filter(row => row.inHistory).length, 5)
  const proof = rows[0].proof!
  assert.equal(proof.round, 2)
  assert.equal(proof.sha, createHash('sha256').update(data).digest('hex'))
  assert.equal((await readFolderPhoto(batch, proof, true, () => true, bridge)).size, data.length)
  assert.deepEqual(Buffer.from(await (await readFolderPhoto(batch, proof, false, () => true, bridge)).arrayBuffer()), data)
  const args = { ...key, ...proof, preview: false }
  for (const different of [{ id: '../other' }, { token:randomUUID() }, { batchId:randomUUID() }, { copy:2 }, { round:1 }, { sha:'0'.repeat(64) }, { preview:'no' }])
    await assert.rejects(store.picture({ ...args,...different }))
  const changed = Buffer.from(data)
  changed[20] ^= 1
  await writeFile(join(dir, 'R002-01.png'), changed)
  await assert.rejects(store.picture(args))
  await rm(join(dir, 'R005-02.png'))
  const renewed = await scanFolder(batch, slots, bridge)
  assert.deepEqual(renewed.map(row => !!row.proof), [false,true,true,false,true,true])
  const moved = join(root,'moved')
  await rename(dir, moved)
  await assert.rejects(store.picture(args))
})

test('privacy precedes desktop reads, wrong result ID, ambiguous identities and missing queue metadata never fall back to position', async () => {
  const batch = make()
  const items = shots(batch)
  items[1].privateLocal = true
  batch.items[2].resultId = randomUUID()
  batch.items[3].exposure = undefined
  const marks = { ['result:' + items[4].id]: true as const, ['job:' + items[5].id]: true as const }
  const slots = folderSlots(batch, items, marks)
  assert.deepEqual(slots.map(s => [s.position, s.available]), [[1,true],[3,false],[4,false]])
  const calls: unknown[] = []
  const desktop = { catalog: async (req:any) => { calls.push(req.items); return { verified:[] } } } as BatchOutput
  await scanFolder(batch, slots, desktop)
  assert.deepEqual(calls, [[slots[0].exposure]])
  assert.throws(() => folderSlots(batch, [...items,items[0]], marks))
  batch.items[2].exposure = batch.items[0].exposure
  assert.throws(() => folderSlots(batch, [], {}))
  batch.snapshot.recipe.privateLocal = true
  assert.equal(folderSlots(batch, [], {}).length, 0)
})

test('only the same receipt is eligible; a changed SHA or copy is not a pass', async () => {
  const batch = make()
  const slots = folderSlots(batch, [], {})
  const proof: OutputProof = { ...slots[0].exposure!, sha:'a'.repeat(64),size:512,ext:'png' }
  const marks = decideFolder({}, [{ proof, pass:true }])
  assert.ok(hasPassed(marks, proof))
  assert.ok(!hasPassed(marks, { ...proof, sha:'b'.repeat(64) }))
  assert.ok(!hasPassed(marks, { ...proof, copy:2 }))
  assert.ok(!sameFile(proof, { ...proof, size:514 }))
  assert.equal(joinFolderProofs(slots,[{ ...proof, round:4 }])[0].proof, undefined)
  assert.deepEqual(readFolderMarks({ ...marks, prompt:true, token:'secret' }), marks)
  assert.deepEqual(decideFolder(marks,[{proof,pass:false}]),{})
  const wrong = { picture:async()=>({ data,sha:proof.sha }) } as unknown as BatchOutput
  await assert.rejects(readFolderPhoto(batch, { ...proof,size:data.length }, false, () => true, wrong))
  await assert.rejects(readFolderPhoto(batch, proof, true, () => false, wrong))
})

test('one-per-round replaces a missing sibling pass, keeps other rounds and cannot revive unknown files', () => {
  const slots = folderSlots(make(), [], {})
  const [original, sibling, other] = slots.map(row => ({...row.exposure!,sha:'d'.repeat(64),size:512,ext:'png' as const}))
  const marks = decideFolder({},[original,other].map(proof => ({proof,pass:true})))
  const rows = joinFolderProofs(slots,[sibling,other])
  const picked = chooseFolderCopy(marks,rows,sibling)
  assert.deepEqual([original,sibling,other].map(p=>hasPassed(picked,p)),[false,true,true])
  assert.deepEqual([original,sibling,other].map(p=>hasPassed(marks,p)),[true,false,true])
  assert.throws(()=>chooseFolderCopy(marks,rows,original))
  assert.throws(()=>chooseFolderCopy(marks,rows,{...sibling,sha:'b'.repeat(64)}))
})

test('20 history records, 12 passed originals without any keep slots: accurate ZIP and independent parts', async () => {
  const batch = make(Array.from({length:10},(_,i)=>i*2+1),2)
  const history = shots(batch)
  const passed: Reviews = {}
  for (const item of history.slice(0,12)) passed[reviewKey(item)] = { pass:true, issues:[] }
  const files = historyPassed(history, {}, passed, [batch])
  assert.equal(files.length,12)
  const zip = unzipSync(new Uint8Array(await (await passedZip(files)).arrayBuffer()))
  assert.deepEqual(Object.keys(zip),['R001-01.png','R001-02.png','R003-01.png','R003-02.png','R005-01.png','R005-02.png',
    'R007-01.png','R007-02.png','R009-01.png','R009-02.png','R011-01.png','R011-02.png'])
  for (const bytes of Object.values(zip)) assert.equal(Buffer.compare(bytes, data), 0)
  assert.deepEqual(passedVolumes(files, (data.length+512)*5).map(p => p.length), [5,5,2])
  await assert.rejects(passedZip([files[0],files[0]]))
  await assert.rejects(passedZip([{ ...files[0],stem:'../a' }]))
  await assert.rejects(passedZip(files, () => false))
  history[0].imageUrl = 'https://example.invalid/never'
  history[1].imageUrl = 'blob:unknown'
  history[2].privateLocal = true
  history[3].importedWork = { restricted:true } as never
  assert.equal(historyPassed(history, { ['result:'+history[4].id]: true }, passed, [batch]).length,7)
})

test('mixed passes / retention / manual selection have their own eligibility and show omissions',()=>{
  const batch=make([1,2,3],1)
  const items=shots(batch)
  items[1].retained=true
  items[2].retained=true;items[2].privateLocal=true
  const marks:Reviews={[reviewKey(items[0])]:{issues:[],pass:true},[reviewKey(items[1])]:{issues:['face']},[reviewKey(items[2])]:{issues:[],pass:true}}
  const approved=historyDelivery(items,{},marks,[batch])
  assert.deepEqual(approved.files.map(f=>f.stem),['R001-01'])
  assert.deepEqual(approved.skipped,{private:1,unavailable:0,invalid:0})
  const checked=historyDelivery(items,{},marks,[batch],true)
  assert.deepEqual(checked.files.map(f=>f.stem),['R001-01','R002-01'])
  items[0].imageUrl='https://invalid.example/'
  assert.deepEqual(historyDelivery(items,{},marks,[batch],true).skipped,{private:1,unavailable:1,invalid:0})
  assert.equal(historyDelivery([items[1],items[1]],{},marks,[batch],true).skipped.invalid,2)
})

test('reversed history groups by explicit 2/5/9 receipt and actual copy, with holes and a transactional pass/undo',()=>{
  for(const copies of [1,2,4,8]){
    const batch=make([2,5,9],copies)
    const hist=shots(batch).reverse()
    assert.equal(historyRounds(hist,[batch],{}).length,0)
    batch.director={title:'x',shoot:{planId:randomUUID(),rounds:9,copies} as never}
    if(copies===1){assert.equal(historyRounds(hist,[batch],{}).length,0);continue}
    const available=hist.filter(p=>p.id!==batch.items[copies].id)
    const rows=historyRounds(available,[batch],{})
    assert.deepEqual(rows.map(r=>r.round),[2,5,9])
    assert.equal(rows[1].slots[0],undefined)
    assert.equal(rows[1].slots[1]?.id,batch.items[copies+1].id)
    const first=rows[0].slots[0]!,second=rows[0].slots[1]!
    const saved:Reviews={[reviewKey(first)]:{issues:[],pass:true},[reviewKey(second)]:{issues:['limbs']}}
    const next=applyRoundChoice(saved,saved,rows[0],{id:second.id},hist)
    assert.ok(!next[reviewKey(first)]&&next[reviewKey(second)].pass)
    assert.throws(()=>applyRoundChoice(saved,next,rows[0],{id:second.id},hist))
    assert.deepEqual(applyRoundChoice(next,next,rows[0],{restore:saved},hist),saved)
    batch.items[0].exposure=undefined
    assert.equal(historyRounds(hist,[batch],{}).length,0)
  }
})

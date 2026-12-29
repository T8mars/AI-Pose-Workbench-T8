import {test} from 'node:test'
import assert from 'node:assert/strict'
import { bindReplies, deliveryScope, readBook, resolvePages, SHELF_LIFE, type Sheet } from '../src/lib/shareCopies'
import {createHash} from 'node:crypto'

const now=Date.now()
const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const files=Array.from({length:24},(_,i)=>({
  key:'local-'+i,stem:'photo'+i,size:1,read:async()=>new Blob([i%2?'x':'y']),
}))
const make=(n:number,scope=sha('approved')):Sheet=>({
  id:'S-'+String(n).padStart(10,'0'),created:now,booklet:{id:'a'.repeat(32),page:n,total:2,scope},
  rows:files.slice(n*12-12,n*12).map((f,i)=>({key:sha(f.key),digest:sha(i%2?'x':'y')})),
})
const [one,two]=[make(1),make(2)]
const book=[two,one],a=one.id+' C02',b=two.id+' C07'
const valid=a+'\n'+b

test('multiple replies require each page ID, matching scope, distinct page and file keys; never silently drop a line',()=>{
  assert.equal(resolvePages('C02',book,'',now),null)
  assert.equal(resolvePages('C02',[one],'',now),null)
  assert.equal(resolvePages('C02',book,two.id,now)![0].sheet.id,two.id)
  const pages=resolvePages('\n'+b.toLowerCase()+' c02\r\n'+a+'、Ｃ０７\n',book,'',now)!
  assert.deepEqual(pages.map(x=>[x.sheet.id,x.indices]),[[one.id,[1,6]],[two.id,[1,6]]])
  assert.ok(pages[0].reordered)
  for(const raw of ['',a+'\nC07',b+'\n'+b,valid+' C07',valid+'\n❓',valid+' C00',valid+' C13',valid+' C2',valid+'-C11',
                    valid+' https://example.test',valid+' C01'.repeat(50),one.id+'\n'+b,'S-ZZZZ000000 C02\n'+b,valid+'\n'+a,
                    valid+'\n'+two.id+' C01',valid.replace(/S-/g,''),valid.replace('\n',' '),a+'\n'+one.id+' C07']){
    assert.throws(()=>resolvePages(raw,book,two.id,now))
  }
  assert.throws(()=>resolvePages(valid,book,'',now+SHELF_LIFE))
  assert.throws(()=>resolvePages(valid,book,'',now-1))
  for(const wrong of [undefined,{...two.booklet!,id:'b'.repeat(32)},{...two.booklet!,scope:sha('checked')},
      {...two.booklet!,total:3},{...two.booklet!,page:1},{...two.booklet!,page:0}]){
    assert.throws(()=>resolvePages(valid,[one,{...two,booklet:wrong}],'',now))
  }
  assert.throws(()=>resolvePages(valid,[one,{...two,rows:one.rows}],'',now))
  assert.deepEqual(readBook([one,one],now),[])
})

test('responses map to exact bytes, even after sorting; reject changed data, partial selection and mixed projects',async()=>{
  const scope=await deliveryScope(files,'checked')
  const ans=resolvePages(valid,[make(1,scope),make(2,scope)],'',now)!
  const bound=await bindReplies([...files].reverse(),ans,'checked')
  assert.deepEqual(bound.map(x=>x.picks[0].key),['local-1','local-18'])
  assert.equal(await (await bound[1].picks[0].read()).text(),'y')
  await assert.rejects(bindReplies(files,ans,'approved'))
  await assert.rejects(bindReplies(files.slice(1),ans,'checked'))
  await assert.rejects(bindReplies(files.map(x=>({...x,planId:'elsewhere'})),ans,'checked'))
  const updated=await bindReplies(files.map(x=>({...x,read:async()=>new Blob(['!'])})),ans,'checked')
  await assert.rejects(updated[0].picks[0].read())
})

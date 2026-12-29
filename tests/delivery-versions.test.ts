import assert from 'node:assert/strict'
import {test} from 'node:test'
import {assertVersionScope,deliveryVersions,versionScope} from '../src/lib/deliveryVersions'
import {reviewKey,type Reviews} from '../src/lib/photoSurvey'
import type {GenerationHistoryItem as Photo} from '../src/types/gallery'

const image=(id:string,createdAt:number,parentId?:string)=>({id,createdAt,batchId:'same',
  imageUrl:'sample:'+id,prompt:'same',model:'model',snapshot:{recipe:{
    editBranch:parentId?{parentId,referenceId:'ref-'+id,restricted:false,target:'extra'}:undefined,
  }}} as Photo)
const root=image('root',1),a=image('a',2,'root'),b=image('b',3,'root'),c=image('c',4,'a'),other=image('unrelated',1)
const rows=[root,b,a,c,other]
const files=rows.map(item=>({key:reviewKey(item),size:1,stem:'img',read:async()=>new Blob(['.'])}))
const members=versionScope(rows,rows,{})
const group=members.byKey.get(reviewKey(c))!
const picks=new Map([[group.root,{key:reviewKey(c),signature:group.signature}]])
test('follow actual edges across two generations, not equal prompts, sibling copies or names',()=>{
  assert.deepEqual(group.members,[root,a,b,c])
  assert.equal(deliveryVersions(files,members,new Map()).pending.length,1)
  const v=deliveryVersions(files,members,picks)
  assert.equal(v.blocked,false)
  assert.deepEqual(v.files,[files[3],files[4]])
  assert.equal(deliveryVersions(files.filter((_,i)=>i!==3),members,picks).blocked,true)
  const filtered=versionScope([c,b,other],rows,{})
  assert.deepEqual(filtered.byKey.get(reviewKey(b))!.members,[b,c])
  assert.equal(deliveryVersions(files.slice(3),filtered,picks).stale,true)
  assert.equal(deliveryVersions(files.slice(3),filtered,new Map()).blocked,false)
})
test('missing, private, newer, ambiguous and cyclic ancestors never become another valid group or substitute',()=>{
  for(const history of [rows.slice(1),[root,...rows],[...rows.slice(1),image('root',8)],
      [image('root',1,'root'),...rows.slice(1)],[{...root,privateLocal:true as const},...rows.slice(1)],
      [{...root,imageUrl:''},...rows.slice(1)]]){
    const scope=versionScope([c],history,{})
    assert.equal(scope.byKey.size,0)
    assert.equal(deliveryVersions([files[3]],scope,new Map()).missing,true)
  }
  assert.equal(versionScope([c],rows,{'result:root':true}).byKey.size,0)
})
test('pre/post archive and preview checks include parents, siblings, pass state, and live permissions',()=>{
  const reviews:Reviews=Object.fromEntries(files.map(f=>[f.key,{issues:[],pass:true}]))
  const check=(saved=rows,marks={},next=reviews)=>assertVersionScope(members,[files[3]],rows,saved,marks,reviews,next,false)
  check()
  for(const saved of [rows.slice(1),rows.slice(0,3),[...rows.slice(0,3),image('c',4,'b'),other],
      [{...root,imageUrl:'changed'},...rows.slice(1)],rows.filter(x=>x!==b)]){
    assert.throws(()=>check(saved))
  }
  assert.throws(()=>check(rows,{'result:b':true}))
  assert.throws(()=>check(rows,{},{}))
})

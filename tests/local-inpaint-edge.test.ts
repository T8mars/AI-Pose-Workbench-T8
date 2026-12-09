import assert from 'node:assert/strict'
import {test} from 'node:test'
import {proposeRetouchEdge,retouchPatchHas} from '../src/lib/localInpaintEdge'

test('selected similar strip stops at protected pixels, strong color boundaries, and the manual radius',()=>{
 const width=20,height=12,n=width*height
 const index=(x:number,y:number)=>y*width+x
 const rgba=new Uint8ClampedArray(n*4)
 const core=new Uint8Array(n),guard=new Uint8Array(n)
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=index(x,y)
  rgba.set(x<13?[199,83,49,255]:[65,72,82,255],i*4)
  if(x<9)core[i]=1
  if(y===4)guard[i]=1
 }
 const first=proposeRetouchEdge({rgba,core,editable:core,guard,width,height,seedX:9,seedY:2,limit:3})
 assert.equal(first.count,12)
 assert.equal(retouchPatchHas(first.bits,index(11,3)),true)
 assert.equal(retouchPatchHas(first.bits,index(12,3)),false)
 assert.equal(retouchPatchHas(first.bits,index(11,4)),false)
 assert.equal(retouchPatchHas(first.bits,index(11,5)),false)
 const enlarged=Uint8Array.from(core,(x,i)=>Number(Boolean(x)||retouchPatchHas(first.bits,i)))
 const again=proposeRetouchEdge({rgba,core,editable:enlarged,guard,width,height,seedX:13,seedY:2,limit:3})
 assert.equal(again.count,0)
})

test('an alpha void and dissimilar protected accessory never join a proposed outline',()=>{
 const width=12,height=7,n=width*height
 const rgba=new Uint8ClampedArray(n*4)
 const src=(x:number,y:number)=>y*width+x
 const core=Uint8Array.from({length:n},(_,i)=>Number(i%width<5))
 for(let i=0;i<n;i++)rgba.set([232,191,62,255],i*4)
 for(const [x,y,c] of [[6,2,[235,202,186,255]],[7,2,[232,191,62,0]]] as const)rgba.set(c,src(x,y)*4)
 const proof=proposeRetouchEdge({rgba,core,editable:core,guard:new Uint8Array(n),width,height,seedX:5,seedY:2,limit:5})
 assert.ok(proof.count>0)
 assert.equal(retouchPatchHas(proof.bits,src(6,2)),false)
 assert.equal(retouchPatchHas(proof.bits,src(7,2)),false)
 assert.throws(()=>proposeRetouchEdge({rgba,core,editable:core,guard:new Uint8Array(n),width,height,seedX:5,seedY:2,limit:7}))
})

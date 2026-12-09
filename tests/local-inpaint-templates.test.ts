import assert from 'node:assert/strict'
import {test} from 'node:test'
import {buildLocalInpaintGraph,compositeInpaintRgba} from '../src/lib/localInpaintRaster'
import {connectedInpaintColor,inpaintCoverage,inpaintRegionContains,isInpaintTemplate,scopedInpaintPrompts,templateMatte} from '../src/lib/localInpaintTemplates'

const width=17,height=13
const selected=Uint8Array.from({length:width*height},(_,i)=>{
  const x=i%width,y=Math.floor(i/width)
  return x>=5&&x<12&&y>=3&&y<10?255:0
})
const at=(x:number,y:number)=>x+y*width
test('background template inverts foreground selection and feathers only outside, including image corners',()=>{
  const mask=templateMatte(selected,width,height,2,'background')
  assert.equal(mask[at(5,3)],0)
  assert.equal(mask[at(8,6)],0)
  assert.ok(mask[at(4,6)]>0&&mask[at(4,6)]<255)
  assert.equal(mask[at(0,0)],255)
  assert.equal(mask[at(16,12)],255)
  assert.equal(inpaintCoverage(mask).protected,49)
  assert.deepEqual(inpaintCoverage(templateMatte(selected,width,height,0,'background')),{editable:172,protected:49,strong:172})
})
test('garment template feathers only inward, preserves all unpainted pixels and the free mask remains unrestricted',()=>{
  const mask=templateMatte(selected,width,height,2,'garment')
  assert.equal(mask[at(8,6)],255)
  assert.ok(mask[at(5,6)]>0&&mask[at(5,6)]<255)
  assert.equal(mask[at(4,6)],0)
  assert.equal(inpaintCoverage(mask).editable,49)
  assert.ok(templateMatte(selected,width,height,2)[at(4,6)]>0)
  const src=new Uint8ClampedArray(mask.length*4).fill(211),out=new Uint8ClampedArray(mask.length*4).fill(31)
  const result=compositeInpaintRgba(src,out,mask)
  for(let i=0;i<mask.length;i++) {
    if(!selected[i]) assert.deepEqual(result.slice(4*i,4*i+4),src.slice(4*i,4*i+4))
  }
})
test('explicit template locks take priority over both later erase and paint, including partial coverage',()=>{
  const lock=new Uint8Array(selected.length),free=new Uint8Array(selected.length)
  const protect=at(8,6)
  lock[protect]=1
  const background=templateMatte(free,width,height,2,'background',lock)
  const garment=templateMatte(selected,width,height,2,'garment',lock)
  assert.equal(background[protect],0)
  assert.equal(garment[protect],0)
  assert.ok(background[at(9,6)]>0&&background[at(9,6)]<255)
  assert.ok(garment[at(9,6)]>0&&garment[at(9,6)]<255)
  assert.equal(templateMatte(free,width,height,2,'background')[protect],255)
  assert.equal(templateMatte(selected,width,height,2,'garment')[protect],255)
  assert.deepEqual(templateMatte(selected,width,height,2,undefined,lock),templateMatte(selected,width,height,2))
  assert.throws(()=>templateMatte(selected,width,height,2,'garment',new Uint8Array(1)),/invalid-guard-matte/)
})
test('archived mode scopes positive and negative text without changing legacy freehand prompts',()=>{
  assert.equal(isInpaintTemplate('free'),false)
  assert.equal(isInpaintTemplate('background'),true)
  assert.equal(isInpaintTemplate('garment'),true)
  assert.deepEqual(scopedInpaintPrompts(undefined,'  free text  '),{positive:'  free text  ',negative:''})
  const bg=scopedInpaintPrompts('background','snowy park')
  assert.match(bg.positive,/^Empty background plate, no foreground subject\. snowy park\./)
  assert.match(bg.negative,/person, people, face/)
  const garment=scopedInpaintPrompts('garment','olive linen')
  assert.match(garment.positive,/^Change only the color or material of the selected garment: olive linen\./)
  assert.match(garment.negative,/changed neckline/)
  assert.throws(()=>scopedInpaintPrompts('background',' '.repeat(5)))
  assert.throws(()=>scopedInpaintPrompts('garment','x'.repeat(321)))
})
test('area sampled by color does not jump through a different-colored boundary',()=>{
  const image=new Uint8ClampedArray(5*5*4).fill(255)
  for(let y=0;y<5;y++)for(let c=0;c<3;c++)image[(2+5*y)*4+c]=34
  const result=connectedInpaintColor(image,5,5,0,0,15)
  assert.equal(result.count,10)
  assert.equal(inpaintRegionContains(result.bits,5*4+1),true)
  assert.equal(inpaintRegionContains(result.bits,2),false)
  assert.equal(inpaintRegionContains(result.bits,3),false)
  assert.throws(()=>connectedInpaintColor(image,5,5,-1,0,15))
})
test('garment workflow retains original latents and applies its pixel mask as a noise mask',()=>{
  const garment=buildLocalInpaintGraph('local.safetensors',23,.55,'garment')
  assert.equal(garment['7'].class_type,'VAEEncode')
  assert.deepEqual(garment['8'].inputs.latent_image,['11',0])
  assert.deepEqual(garment['11'],{class_type:'SetLatentNoiseMask',inputs:{samples:['7',0],mask:['4',0]}})
  const plain=buildLocalInpaintGraph('local.safetensors',23,.55)
  assert.equal(plain['7'].class_type,'VAEEncodeForInpaint')
  assert.deepEqual(plain['8'].inputs.latent_image,['7',0])
})
test('backdrop graph uses no image inputs or masks and generates at the exact padded geometry',()=>{
  const bg=buildLocalInpaintGraph('local.safetensors',23,.55,'background',{width:104,height:80})
  assert.deepEqual(bg['12'],{class_type:'EmptyLatentImage',inputs:{width:104,height:80,batch_size:1}})
  assert.equal(bg['8'].inputs.denoise,1)
  assert.deepEqual(bg['8'].inputs.latent_image,['12',0])
  assert.ok(!Object.values(bg).some(n=>/LoadImage|Mask|VAEEncode/.test(n.class_type)))
  assert.throws(()=>buildLocalInpaintGraph('local.safetensors',23,.55,'background',{width:103,height:80}))
})

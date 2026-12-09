import assert from 'node:assert/strict'
import {test} from 'node:test'
import {isRetouchColor,monochromeRetouchPlate,tintRetouchSelection,transferGarmentSurface} from '../src/lib/localInpaintColor'
import {compositeInpaintRgba} from '../src/lib/localInpaintRaster'

test('the requested shade anchors the median without replacing protected pixels or flattening the light range',()=>{
  const pixels=new Uint8ClampedArray([8,51,99,255,90,90,90,255,130,130,130,255,180,180,180,255])
  const matte=Uint8Array.of(0,255,255,255)
  const result=tintRetouchSelection(pixels,matte,'#683a91')
  assert.deepEqual(Array.from(result.slice(0,4)),[8,51,99,255])
  assert.deepEqual(Array.from(result.slice(8,12)),[104,58,145,255])
  assert.ok(result[4]<result[8]&&result[8]<result[12])
  assert.equal(isRetouchColor('#33A4d2'),true)
  assert.equal(isRetouchColor('rgba(1,1,1,1)'),false)
})
test('a blanket recolor or generated silhouette cannot replace source RGB or edges',()=>{
  const w=16,h=12
  const rgba=new Uint8ClampedArray(w*h*4)
  const produced=new Uint8ClampedArray(w*h*4)
  const mask=new Uint8Array(w*h)
  for(let i=0;i<mask.length;i++){
    rgba.set([70,75,80,255],4*i)
    produced.set([180,180,180,255],4*i)
    mask[i]=i%w>1?255:0
  }
  const back=transferGarmentSurface(rgba,produced,mask,w,h)
  assert.deepEqual(back,rgba)
  produced.set([215,215,215,255],4*57)
  const textured=transferGarmentSurface(rgba,produced,mask,w,h)
  assert.ok(textured[4*57]>70&&textured[4*57]<95)
  assert.deepEqual(textured.slice(0,8),rgba.slice(0,8))
  const composite=compositeInpaintRgba(rgba,textured,mask)
  for(let i=0;i<mask.length;i++)if(!mask[i]) assert.deepEqual(composite.slice(4*i,4*i+4),rgba.slice(4*i,4*i+4))
})
test('monochrome preserves broad scene lighting but cannot retain a generated fixture or ring',()=>{
  const w=31,h=25
  const make=(slope:boolean)=>Uint8ClampedArray.from({length:w*h*4},(_,i)=>{
    if(i%4===3)return 255
    const x=Math.floor(i/4)%w,y=Math.floor(i/4/w)
    const circle=Math.abs(Math.hypot(x-15,y-12)-6)<1
    return circle?235:slope?60+x*4:110
  })
  const flat=monochromeRetouchPlate(make(false),w,h,'#5d6587')
  for(let i=0;i<flat.length;i+=4)assert.deepEqual(Array.from(flat.slice(i,i+4)),[93,101,135,255])
  const lit=monochromeRetouchPlate(make(true),w,h,'#5d6587')
  assert.ok(lit[(w-1)*4]>lit[0])
  for(let y=1;y<h;y++)assert.deepEqual(lit.slice(y*w*4,(y+1)*w*4),lit.slice(0,w*4))
})

test('template plate rejects hidden RGB and zero confidence in paired lighting samples',()=>{
  const w=40,h=32
  const a=new Uint8ClampedArray(w*h*4)
  const b=new Uint8ClampedArray(a.length)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=4*(y*w+x)
    if(x<w/2){
      a.set([10,10,10,0],k)
      b.set([255,255,255,0],k)
    }else{
      const v=64+2*y
      a.set([v,v,v,255],k);b.set([v,v,v,255],k)
    }
  }
  const va=monochromeRetouchPlate(a,w,h,'#99704c'),vb=monochromeRetouchPlate(b,w,h,'#99704c')
  assert.deepEqual(va,vb)
  assert.notDeepEqual(va.subarray(0,3),va.subarray((h-1)*w*4,(h-1)*w*4+3))
})

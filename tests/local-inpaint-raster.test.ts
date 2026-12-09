import assert from 'node:assert/strict'
import test from 'node:test'
import { buildLocalInpaintGraph, compositeInpaintRgba, compositeInpaintTemplateRgba, featherMask, inpaintGeometry, loopbackInpaintBase, pointToSource } from '../src/lib/localInpaintRaster'

test('native coordinates remain aligned at different display scales; model input pads right/bottom only', () => {
  assert.deepEqual(inpaintGeometry(1001,799),{width:1001,height:799,paddedWidth:1008,paddedHeight:800})
  assert.deepEqual(pointToSource(202,120,{left:2,top:20,width:400,height:200},1200,600),{x:600,y:300})
  assert.throws(()=>inpaintGeometry(12000,800),/inpaint-size/)
})

test('edit compositing preserves every RGBA byte outside the finite feather support', () => {
  const width=128,height=128
  const original=new Uint8ClampedArray(width*height*4)
  const generated=new Uint8ClampedArray(original.length)
  for(let i=0;i<original.length;i++){ original[i]=i%253; generated[i]=224-i%217 }
  for(const [baseX,baseY,w,h] of [[12,11,11,17],[31,61,24,4],[3,7,43,28]]) {
    for(const radius of [0,1,4,9]) {
      const hard=new Uint8Array(width*height)
      for(let y=baseY;y<baseY+h;y++) hard.fill(255,y*width+baseX,y*width+baseX+w)
      const matte=featherMask(hard,width,height,radius)
      const result=compositeInpaintRgba(original,generated,matte)
      let changed=0,unmasked=0
      for(let y=0;y<height;y++) for(let x=0;x<width;x++){
        const a=y*width+x
        if(x<baseX-radius || y<baseY-radius || x>=baseX+w+radius || y>=baseY+h+radius) assert.equal(matte[a],0)
        const from=a*4,to=from+4
        if(matte[a]===0){ assert.deepEqual(result.subarray(from,to),original.subarray(from,to)); unmasked++ }
        else if(result.subarray(from,to).some((v,i)=>v!==original[from+i])) changed++
      }
      assert.ok(changed>0 && unmasked>0)
    }
  }
  assert.throws(()=>compositeInpaintRgba(original,new Uint8ClampedArray(8),new Uint8Array(width*height)),/size-mismatch/)
})

test('rejects non-local/unpinned destinations and wires the fixed image, grayscale mask and sampler', () => {
  const here='http://127.0.0.1:4173'
  assert.equal(loopbackInpaintBase('/comfy/port/8188',here),'/comfy/port/8188')
  assert.equal(loopbackInpaintBase('http://127.0.0.1:8188',here),'http://127.0.0.1:8188')
  for(const bad of ['/comfy','https://127.0.0.1:8188','http://127.0.0.1.evil:8188','http://127.0.0.1:8188/custom','http://127.0.0.1:8188?out=foo','http://127.0.0.1:99000','http://192.168.1.12:8188','//127.0.0.1:8188']) {
    assert.equal(loopbackInpaintBase(bad,here),undefined,bad)
  }
  assert.equal(loopbackInpaintBase('/comfy/port/8188','https://example.invalid'),undefined)
  const graph=buildLocalInpaintGraph('installed.safetensors',42,0.7)
  assert.deepEqual(graph['7'].inputs.mask,['4',0])
  assert.equal(graph['4'].inputs.channel,'red')
  assert.deepEqual(graph['8'].inputs.latent_image,['7',0])
  assert.throws(()=>buildLocalInpaintGraph('https://example.invalid/model',42,0.7))
})

test('template keeps source opacity and attenuates low-alpha candidate RGB without altering the free mask', () => {
  const original=new Uint8ClampedArray([
    20,60,100,255, 20,60,100,255, 20,60,100,128,
    20,60,100,255, 20,60,100,0, 20,60,100,255,
  ])
  const edited=new Uint8ClampedArray([
    220,160,0,0, 220,160,0,64, 220,160,0,255,
    220,160,0,255, 220,160,0,255, 220,160,0,0,
  ])
  const matte=new Uint8Array([0,255,255,128,255,255])
  assert.deepEqual(Array.from(compositeInpaintTemplateRgba(original,edited,matte)),[
    20,60,100,255, 70,85,75,255, 220,160,0,128,
    120,110,50,255, 20,60,100,0, 20,60,100,255,
  ])
  assert.equal(compositeInpaintRgba(original,edited,matte)[7],64)
  assert.equal(compositeInpaintRgba(original,edited,matte)[11],255)
  assert.equal(compositeInpaintRgba(original,edited,matte)[23],0)
  assert.throws(()=>compositeInpaintTemplateRgba(original,edited,matte,new Uint8ClampedArray(4)),/size-mismatch/)
})

test('opaque retouch color transform cannot manufacture opacity evidence',()=>{
  const src=new Uint8ClampedArray([33,88,121,255, 33,88,121,192])
  const plate=new Uint8ClampedArray([231,67,10,255, 231,67,10,255])
  const raw=new Uint8ClampedArray([255,0,0,0, 205,0,0,25])
  const out=compositeInpaintTemplateRgba(src,plate,new Uint8Array([255,255]),raw)
  assert.deepEqual(Array.from(out.subarray(0,4)),[33,88,121,255])
  assert.deepEqual(Array.from(out.subarray(4)),[52,86,110,192])
  assert.deepEqual(Array.from(raw),[255,0,0,0,205,0,0,25])
})


test('native RGBA PNG round-trip preserves straight colors in hidden and half-alpha samples', async () => {
  const { plainPngRgba, losslessRgbaPng } = await import('../src/lib/inpaintPngPixels')
  const w=65,h=67
  const rgba=Uint8ClampedArray.from({length:w*h*4},(_,i)=>i%4===3 ? [0,65,128,255][Math.floor(i/4)%4] : (i*19+23)%256)
  const blob=await losslessRgbaPng(rgba,w,h)
  assert.deepEqual(await plainPngRgba(blob,w,h),rgba)
  assert.equal(await plainPngRgba(blob,w+1,h),undefined)
  assert.equal(await plainPngRgba(new Blob([blob],{type:'image/jpeg'}),w,h),undefined)
})

test('native PNG reader does not accept ordinary damaged or truncated files as exact samples', async () => {
  const { plainPngRgba, losslessRgbaPng } = await import('../src/lib/inpaintPngPixels')
  const w=64,h=64
  const original=await losslessRgbaPng(new Uint8ClampedArray(w*h*4),w,h)
  const bytes=new Uint8Array(await original.arrayBuffer())
  assert.equal(await plainPngRgba(new Blob([bytes.subarray(0,-5)],{type:'image/png'}),w,h),undefined)
  bytes[41]^=1
  assert.equal(await plainPngRgba(new Blob([bytes],{type:'image/png'}),w,h),undefined)
})

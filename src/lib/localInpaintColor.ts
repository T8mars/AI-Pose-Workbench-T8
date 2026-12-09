type RGB=readonly [number,number,number]
const linear=new Float32Array(256)
for(let i=0;i<256;i++){const s=i/255;linear[i]=s<=.04045?s/12.92:((s+.055)/1.055)**2.4}
const byte=(x:number)=>Math.round(255*(x<=.0031308?12.92*x:1.055*x**(1/2.4)-.055))
const clamp=(x:number,lo:number,hi:number)=>Math.min(hi,Math.max(lo,x))
const luma=(r:number,g:number,b:number)=>.2126*r+.7152*g+.0722*b
const pixelLuma=(data:Uint8ClampedArray,at:number)=>luma(linear[data[at]],linear[data[at+1]],linear[data[at+2]])
export function isRetouchColor(x:unknown):x is string{return typeof x==='string'&&/^#[0-9a-f]{6}$/i.test(x)}
function fromHex(hex:string):RGB {
 const rgb=Number.parseInt(hex.slice(1),16)
 return [linear[(rgb>>>16)&255],linear[(rgb>>>8)&255],linear[rgb&255]]
}

/** Re-light target chroma to a given luminance, compressing gamut toward neutral instead of clipping channels. */
function putShade(out:Uint8ClampedArray,i:number,r:number,g:number,b:number,y:number,target:number) {
 target=clamp(target,0,1)
 if(y<.0001){out[i]=out[i+1]=out[i+2]=byte(target);return}
 const rate=target/y
 const high=Math.max(r,g,b)*rate
 const keep=high>1?(1-target)/(high-target):1
 out[i]=byte(clamp(target+(r*rate-target)*keep,0,1))
 out[i+1]=byte(clamp(target+(g*rate-target)*keep,0,1))
 out[i+2]=byte(clamp(target+(b*rate-target)*keep,0,1))
}

/**
 * Anchor the selected pixels' median to the requested chroma. Native shadows
 * and folds stay ordered by luminance. Never write a pixel with zero coverage.
 */
export function tintRetouchSelection(pixels:Uint8ClampedArray,mask:Uint8Array,color:string) {
 if(pixels.length!==mask.length*4||!isRetouchColor(color))throw new Error('invalid-retouch-color')
 const out=new Uint8ClampedArray(pixels)
 const hist=new Float64Array(256)
 let mass=0
 for(let i=0;i<mask.length;i++)if(mask[i]){
  const weight=mask[i]*pixels[i*4+3]
  hist[byte(pixelLuma(pixels,i*4))]+=weight
  mass+=weight
 }
 if(!mass)return out
 let median=0,total=0
 while(median<255&&(total+=hist[median])<mass*.5)median++
 const mid=linear[median],rgb=fromHex(color)
 const aim=luma(...rgb)
 for(let i=0;i<mask.length;i++)if(mask[i]){
  const at=i*4
  if(!pixels[at+3])continue
  const y=pixelLuma(pixels,at)
  const v=y<mid?aim*(y+.007)/(mid+.007):aim+(1-aim)*(y-mid)/(1-mid+.035)*.78
  putShade(out,at,...rgb,aim,v)
 }
 return out
}

/**
 * A locked-color backdrop is a genuine seamless lighting gradient. Retain
 * only the two image-wide light slopes of the generated plate; no object,
 * text, ring, coarse shadow, or high-frequency shape can survive this fit.
 */
export function monochromeRetouchPlate(pixels:Uint8ClampedArray,width:number,height:number,color:string) {
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<1||height<1||
    pixels.length!==width*height*4||!isRetouchColor(color))throw new Error('invalid-retouch-plate')
 let xSum=0,ySum=0,xSq=0,ySq=0
 const stride=Math.max(1,Math.ceil(Math.sqrt(width*height/87000)))
 // Symmetric sampling keeps the slope independent of the mean lighting.
 for(let y=0;y<Math.ceil(height/2);y+=stride)for(let x=0;x<Math.ceil(width/2);x+=stride){
  const dx=2*(x+.5)/width-1,dy=2*(y+.5)/height-1
  const top=y*width,bottom=(height-1-y)*width,right=width-1-x
  const ai=4*(top+x),bi=4*(top+right),ci=4*(bottom+x),ei=4*(bottom+right)
  const a=pixelLuma(pixels,ai),b=pixelLuma(pixels,bi)
  const c=pixelLuma(pixels,ci),e=pixelLuma(pixels,ei)
  // A gradient sample requires both sides to contain visible model evidence.
  // Zero-alpha hidden RGB must not tint unrelated parts of the plate.
  const ab=Math.min(pixels[ai+3],pixels[bi+3])/255,ce=Math.min(pixels[ci+3],pixels[ei+3])/255
  const ac=Math.min(pixels[ai+3],pixels[ci+3])/255,be=Math.min(pixels[bi+3],pixels[ei+3])/255
  xSum+=dx*(ab*(a-b)+ce*(c-e)); ySum+=dy*(ac*(a-c)+be*(b-e))
  xSq+=2*dx*dx*(ab+ce);ySq+=2*dy*dy*(ac+be)
 }
 const rgb=fromHex(color),aim=luma(...rgb)
 let sx=xSq?xSum/xSq:0,sy=ySq?ySum/ySq:0
 const range=Math.min(.10,.60*aim+.008,.45*(1-aim)+.008)
 const factor=Math.min(1,range/Math.max(.000001,Math.abs(sx)+Math.abs(sy)))
 sx*=factor;sy*=factor
 const out=new Uint8ClampedArray(pixels.length)
 for(let y=0;y<height;y++){
  const base=aim+sy*(2*(y+.5)/height-1)
  for(let x=0;x<width;x++){
   const i=4*(y*width+x)
   putShade(out,i,...rgb,aim,base+sx*(2*(x+.5)/width-1));out[i+3]=255
  }
 }
 return out
}

/**
 * The inpaint candidate supplies a bounded, local luminance detail band, not
 * new garment geometry. The base supplies chroma, illumination, edge
 * topology, and the exact protected pixels. Blur averages ignore zero-mask
 * pixels and the transfer is reduced at strong existing contours.
 */
export function transferGarmentSurface(base:Uint8ClampedArray,edited:Uint8ClampedArray,mask:Uint8Array,width:number,height:number) {
 const size=width*height
 if(base.length!==4*size||edited.length!==4*size||mask.length!==size)throw new Error('invalid-retouch-surface')
 const result=new Uint8ClampedArray(base)
 const radius=clamp(Math.round(Math.min(width,height)/118),2,12)
 const residual=new Float32Array(size),rowSums=new Float32Array(size),rowCounts=new Uint8Array(size)
 for(let i=0;i<size;i++)if(mask[i])residual[i]=pixelLuma(edited,i*4)-pixelLuma(base,i*4)
 for(let y=0;y<height;y++){
  const offset=y*width
  let sum=0,count=0
  for(let x=0;x<Math.min(width,radius+1);x++)if(mask[offset+x]){sum+=residual[offset+x];count++}
  for(let x=0;x<width;x++){
   const i=offset+x
   rowSums[i]=sum;rowCounts[i]=count
   if(x>=radius&&mask[i-radius]){sum-=residual[i-radius];count--}
   if(x+radius+1<width&&mask[i+radius+1]){sum+=residual[i+radius+1];count++}
  }
 }
 for(let x=0;x<width;x++){
  let sum=0,count=0
  for(let y=0;y<Math.min(height,radius+1);y++){const i=y*width+x;sum+=rowSums[i];count+=rowCounts[i]}
  for(let y=0;y<height;y++){
   const i=y*width+x,at=4*i
   if(mask[i]&&count&&base[at+3]){
    const Y=pixelLuma(base,at)
    const boundary=Math.max(
     Math.abs(Y-pixelLuma(base,4*(x?i-1:i))),Math.abs(Y-pixelLuma(base,4*(x+1<width?i+1:i))),
     Math.abs(Y-pixelLuma(base,4*(y?i-width:i))),Math.abs(Y-pixelLuma(base,4*(y+1<height?i+width:i))),
    )
    const weight=.70/(1+14*boundary)
    const bound=Math.min(.045,.26*Y+.003,.38*(1-Y)+.003)
    const delta=clamp((residual[i]-sum/count)*weight,-bound,bound)
    if(Math.abs(delta)>.00005)putShade(result,at,linear[base[at]],linear[base[at+1]],linear[base[at+2]],Y,Y+delta)
   }
   if(y>=radius){const left=i-radius*width;sum-=rowSums[left];count-=rowCounts[left]}
   if(y+radius+1<height){const right=i+(radius+1)*width;sum+=rowSums[right];count+=rowCounts[right]}
  }
 }
 return result
}

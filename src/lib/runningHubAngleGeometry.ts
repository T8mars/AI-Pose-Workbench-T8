/** Candidate-geometry evidence, not registration. Nothing is moved or retouched. */
export type AngleGeometryStatus = 'compatible' | 'risk' | 'unknown'

export type AngleContourWitness = {
  band: 'upper'|'middle'|'lower'
  anchors: number
  unshifted: number
  best: number
  offsetX: number
  offsetY: number
}
export type AngleGeometryReport = {
  status: AngleGeometryStatus
  witnesses: AngleContourWitness[]
  opaqueContourLoss?: { band: AngleContourWitness['band']; usable: number; anchors: number }[]
  severeFrameLoss?: { outsideChangeFraction: number; contourLossFraction: number; anchors: number }
}

type Plane = { width:number; height:number; lum:Float32Array; alpha:Uint8Array }
const MAX_SIDE=512
const MIN_CONTOUR_SUPPORT=.85
const round=(x:number)=>Math.round(x*10000)/10000

function reduce(width:number,height:number,w:number,h:number,bytes:Uint8ClampedArray):Plane {
  const lum=new Float32Array(w*h),alpha=new Uint8Array(w*h)
  for(let y=0;y<h;y++){
    const sy=Math.min(height-1,Math.max(0,(y+.5)*height/h-.5)),r=Math.floor(sy),r1=Math.min(height-1,r+1),t=sy-r
    for(let x=0;x<w;x++){
      const sx=Math.min(width-1,Math.max(0,(x+.5)*width/w-.5)),c=Math.floor(sx),c1=Math.min(width-1,c+1),u=sx-c
      const a=(r*width+c)*4,b=(r*width+c1)*4,d=(r1*width+c)*4,e=(r1*width+c1)*4
      const L=(i:number)=>.2126*bytes[i]+.7152*bytes[i+1]+.0722*bytes[i+2]
      lum[y*w+x]=(L(a)*(1-u)+L(b)*u)*(1-t)+(L(d)*(1-u)+L(e)*u)*t
      alpha[y*w+x]=Math.min(bytes[a+3],bytes[b+3],bytes[d+3],bytes[e+3])
    }
  }
  return {width:w,height:h,lum,alpha}
}
function derivative(p:Plane) {
  const {width:w,height:h,lum}=p
  const smooth=new Float32Array(lum.length),x=new Float32Array(lum.length),y=new Float32Array(lum.length)
  for(let r=1;r<h-1;r++)for(let c=1;c<w-1;c++){
    const i=r*w+c
    smooth[i]=(lum[i-w-1]+2*lum[i-w]+lum[i-w+1]+2*lum[i-1]+4*lum[i]+2*lum[i+1]+lum[i+w-1]+2*lum[i+w]+lum[i+w+1])/16
  }
  for(let r=2;r<h-2;r++)for(let c=2;c<w-2;c++){
    const i=r*w+c
    x[i]=(smooth[i+1]-smooth[i-1])*.5
    y[i]=(smooth[i+w]-smooth[i-w])*.5
  }
  return {x,y}
}
function maskIntegral(mask:Uint8Array,width:number,height:number,w:number,h:number) {
  // Conservative pool. A nonzero native mask sample makes its entire reduced bin unavailable.
  const stride=w+1,sum=new Uint32Array(stride*(h+1))
  for(let y=0;y<h;y++){
    let row=0
    for(let x=0;x<w;x++){
      let marked=0
      const x0=Math.floor(x*width/w),x1=Math.ceil((x+1)*width/w)
      const y0=Math.floor(y*height/h),y1=Math.ceil((y+1)*height/h)
      for(let r=y0;r<y1&&!marked;r++)for(let c=x0;c<x1;c++)if(mask[r*width+c]){marked=1;break}
      row+=marked
      sum[(y+1)*stride+x+1]=sum[y*stride+x+1]+row
    }
  }
  return (x:number,y:number,pad:number)=>{
    const x0=x-pad,y0=y-pad,x1=x+pad+1,y1=y+pad+1
    return sum[y1*stride+x1]-sum[y1*stride+x0]-sum[y0*stride+x1]+sum[y0*stride+x0]
  }
}

// Two independent conditions are needed: broad changes outside the mask AND loss
// of source contours. Color grading alone or insufficient evidence must not block export.
function severeFrameLoss(
  width:number,height:number,base:Uint8ClampedArray,raw:Uint8ClampedArray,mask:Uint8Array,
  p:Plane,q:Plane,ba:ReturnType<typeof derivative>,ca:ReturnType<typeof derivative>,marked:ReturnType<typeof maskIntegral>,
):AngleGeometryReport['severeFrameLoss'] {
  const step=Math.max(1,Math.ceil(Math.sqrt(width*height/120000)))
  let opaqueOutside=0,changedOutside=0
  for(let y=0;y<height;y+=step)for(let x=0;x<width;x+=step){
    const px=y*width+x,i=px*4
    if(mask[px]||base[i+3]<240||raw[i+3]<224)continue
    opaqueOutside++
    const delta=Math.abs(base[i]-raw[i])+Math.abs(base[i+1]-raw[i+1])+Math.abs(base[i+2]-raw[i+2])
    if(delta>=72)changedOutside++
  }
  if(opaqueOutside<1024||changedOutside/opaqueOutside<.10)return undefined
  const w=p.width,h=p.height
  let anchors=0,lost=0
  const vertical=new Set<number>()
  // A small search tolerates harmless edge shifts; do not use source or donor edges near the mask.
  for(let y=6;y<h-6;y+=2)for(let x=6;x<w-6;x+=2){
    const i=y*w+x, energy=ba.x[i]**2+ba.y[i]**2
    if(energy<36||p.alpha[i]<240||marked(x,y,5))continue
    anchors++
    vertical.add(Math.floor(6*y/h))
    let strongest=0
    for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
      const j=i+dx+dy*w
      if(q.alpha[j]>=224)strongest=Math.max(strongest,ca.x[j]**2+ca.y[j]**2)
    }
    if(strongest<energy/4)lost++
  }
  if(anchors<96||vertical.size<2||lost/anchors<.55)return undefined
  return {outsideChangeFraction:round(changedOutside/opaqueOutside),contourLossFraction:round(lost/anchors),anchors}
}

export function assessAngleGeometry(width:number,height:number,base:Uint8ClampedArray,raw:Uint8ClampedArray,mask:Uint8Array):AngleGeometryReport {
  const pixels=width*height
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<64||height<64||width>4096||height>4096||
      pixels>8_388_608||base.length!==4*pixels||raw.length!==4*pixels||mask.length!==pixels) return {status:'unknown',witnesses:[]}
  const scale=Math.min(1,MAX_SIDE/Math.max(width,height))
  const w=Math.round(width*scale),h=Math.round(height*scale)
  if(w<44||h<44)return {status:'unknown',witnesses:[]}
  const p=reduce(width,height,w,h,base),q=reduce(width,height,w,h,raw)
  const ba=derivative(p),ca=derivative(q),sum=maskIntegral(mask,width,height,w,h)
  const frameLoss=severeFrameLoss(width,height,base,raw,mask,p,q,ba,ca,sum)
  if(frameLoss)return {status:'risk',witnesses:[],severeFrameLoss:frameLoss}
  const radius=Math.min(18,Math.max(6,Math.round(Math.min(w,h)*.035)))
  const edge=radius+4
  const bands=[
    {name:'upper',lo:0,hi:.36},
    {name:'middle',lo:.36,hi:.72},
    {name:'lower',lo:.72,hi:1},
  ] as const
  const witnesses:AngleContourWitness[]=[]
  const opaqueContourLoss:NonNullable<AngleGeometryReport['opaqueContourLoss']>=[]
  for(const band of bands){
    // Keep one strong source-selected contour sample per 7x7 cell, not hundreds of
    // nearby samples along a single boundary. Never select using the result image.
    const pts:{i:number;a:number;b:number;e:number}[]=[]
    const islands=new Set<number>()
    const ymax=Math.min(h-edge,Math.floor(band.hi*h))
    for(let r=Math.max(edge,Math.floor(band.lo*h));r<ymax;r+=7){
      for(let c=edge;c<w-edge;c+=7){
        let best=9,next=-1
        for(let y=r;y<Math.min(ymax,r+7);y++)for(let x=c;x<Math.min(w-edge,c+7);x++){
          const i=y*w+x,e=ba.x[i]**2+ba.y[i]**2
          if(e>best&&p.alpha[i]>=240&&!sum(x,y,edge)){best=e;next=i}
        }
        if(next>=0){
          const mid=next%w
          islands.add(Math.floor(6*mid/w))
          pts.push({i:next,a:ba.x[next],b:ba.y[next],e:best})
        }
      }
    }
    if(pts.length<22||islands.size<2)continue
    pts.sort((a,b)=>b.e-a.e);if(pts.length>250)pts.length=250
    // Source anchors are opaque and outside the mask. Missing donor alpha is
    // missing evidence, not a contour displacement or an unfinished job.
    const usable=pts.filter(f=>q.alpha[f.i]>=224).length
    if(usable<MIN_CONTOUR_SUPPORT*pts.length)opaqueContourLoss.push({band:band.name,usable,anchors:pts.length})
    function score(dx:number,dy:number){
      let a=0,b=0,ab=0,support=0
      for(const f of pts){
        const j=f.i+dx+dy*w
        if(q.alpha[j]<224)continue
        const x=ca.x[j],y=ca.y[j]
        a+=f.e;b+=x*x+y*y;ab+=f.a*x+f.b*y;support++
      }
      if(support<MIN_CONTOUR_SUPPORT*pts.length||b<1)return -1
      return ab/Math.sqrt(a*b)
    }
    const fixed=score(0,0)
    let best=fixed,dx0=0,dy0=0
    for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){
      const score0=score(dx,dy)
      if(score0>best+1e-5){
        best=score0;dx0=dx;dy0=dy
      }
    }
    if(best<.45)continue
    witnesses.push({band:band.name,anchors:pts.length,unshifted:round(fixed),best:round(best),offsetX:round(dx0*width/w),offsetY:round(dy0*height/h)})
  }
  const moved=witnesses.filter(x=>x.best>=.52&&x.best-x.unshifted>=.075&&x.unshifted<.87&&Math.hypot(x.offsetX,x.offsetY)>=3).length
  const status:AngleGeometryStatus=moved>=2?'risk':
    witnesses.length>=2&&witnesses.every(x=>x.unshifted>=.83)&&moved===0?'compatible':'unknown'
  return status==='unknown'&&opaqueContourLoss.length>=2
    ? {status,witnesses,opaqueContourLoss}
    : {status,witnesses}
}

// A display-only contour image. It must never feed assessAngleGeometry or export admission.
export function angleComparisonOutline(width:number,height:number,base:Uint8ClampedArray,raw:Uint8ClampedArray){
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<64||height<64||width*height>8_388_608||base.length!==width*height*4||raw.length!==base.length)return
  const scale=Math.min(1,512/Math.max(width,height)),w=Math.round(width*scale),h=Math.round(height*scale)
  if(w<44||h<44)return
  const count=w*h, offsets=new Uint32Array(count),rim:number[]=[]
  let invisible=0,opaque=0
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x,p=(Math.floor((y+.5)*height/h)*width+Math.floor((x+.5)*width/w))*4
    offsets[i]=p
    if(base[p+3]!==255)return
    if(raw[p+3]<=16)invisible++
    if(raw[p+3]>=224)opaque++
    if(y===0||x===0||x===w-1)rim.push(p)
  }
  if(Math.min(invisible,opaque)<count*.03)return
  const center=[0,1,2].map(c=>rim.map(p=>base[p+c]).sort((a,b)=>a-b)[Math.floor(rim.length/2)])
  const delta=(i:number)=>Math.max(Math.abs(center[0]-base[i]),Math.abs(center[1]-base[i+1]),Math.abs(center[2]-base[i+2]))
  const rimDif= rim.map(delta).sort((a,b)=>a-b),noise=rimDif[rimDif.length-1]
  if(noise>7||rimDif[Math.floor((rimDif.length-1)*.95)]>3)return

  // Use the largest connected positive component, then fill only its enclosed holes.
  function silhouette(test:(i:number)=>boolean){
    const fg=Uint8Array.from(offsets,i=>test(i)?1:0),seen=new Uint32Array(count),queue=new Uint32Array(count)
    let label=0,dominant=0,best=0,total=0
    for(let i=0;i<count;i++){
      if(!fg[i]||seen[i])continue
      label++
      let first=0,last=0
      const add=(k:number)=>{if(fg[k]&&!seen[k]){seen[k]=label;queue[last++]=k}}
      add(i)
      while(first<last){
        const k=queue[first++],x=k%w,y=Math.floor(k/w)
        if(x)add(k-1);if(x+1<w)add(k+1);if(y)add(k-w);if(y+1<h)add(k+w)
      }
      total+=last
      if(last>best){best=last;dominant=label}
    }
    if(best<count*.045||best>count*.85||best<total*.98)return
    let first=0,last=0
    const outside=new Uint8Array(count)
    const add=(k:number)=>{if(seen[k]!==dominant&&!outside[k]){outside[k]=1;queue[last++]=k}}
    for(let x=0;x<w;x++){add(x);add((h-1)*w+x)}
    for(let y=1;y<h-1;y++){add(y*w);add(y*w+w-1)}
    while(first<last){
      const k=queue[first++],x=k%w,y=Math.floor(k/w)
      if(x)add(k-1);if(x+1<w)add(k+1);if(y)add(k-w);if(y+1<h)add(k+w)
    }
    return Uint8Array.from(outside,v=>1-v)
  }
  function stable(a:Uint8Array,b:Uint8Array){
    let common=0,union=0
    for(let i=0;i<count;i++){if(a[i]||b[i])union++;if(a[i]&&b[i])common++}
    return union>0&&common/union>=.99
  }
  function bottomContact(s:Uint8Array){
    for(let x=0;x<w;x++)if(s[x])return null
    for(let y=0;y<h;y++)if(s[y*w]||s[y*w+w-1])return null
    let n=0,lo=w,hi=-1
    for(let x=0;x<w;x++)if(s[(h-1)*w+x]){n++;lo=Math.min(lo,x);hi=x}
    if(n&&hi-lo+1!==n)return null
    return n>0
  }
  const source=[2,4,6].map(v=>silhouette(i=>delta(i)>noise+v))
  const donor=[96,128,160].map(v=>silhouette(i=>raw[i+3]>=v))
  const original=source[1],edited=donor[1]
  if(!original||!edited||source.some(s=>!s||!stable(s,original))||donor.some(s=>!s||!stable(s,edited)))return
  const contact=bottomContact(original)
  if(contact===null||[...source,...donor].some(s=>!s||bottomContact(s)!==contact))return
  // A flat rim alone is not a flat scene. Inspect the base well outside
  // the donor silhouette, excluding the nearby area where an edge could shift.
  const distance=Uint16Array.from(edited,v=>v?0:65535)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=y*w+x
    if(x)distance[i]=Math.min(distance[i],distance[i-1]+1)
    if(y)distance[i]=Math.min(distance[i],distance[i-w]+1)
  }
  for(let y=h-1;y>=0;y--)for(let x=w-1;x>=0;x--){
    const i=y*w+x
    if(x+1<w)distance[i]=Math.min(distance[i],distance[i+1]+1)
    if(y+1<h)distance[i]=Math.min(distance[i],distance[i+w]+1)
  }
  let distant=0,nonFlat=0
  for(let i=0;i<count;i++)if(distance[i]>=12){
    distant++
    if(delta(offsets[i])>noise+6)nonFlat++
  }
  if(distant<count*.05||nonFlat>distant*.015)return
  const pixels=new Uint8ClampedArray(count*4)
  let marked=0
  const edge=(v:Uint8Array,i:number)=>v[i]&&(!v[i-1]||!v[i+1]||!v[i-w]||!v[i+w])
  for(let y=1;y<h-2;y++)for(let x=1;x<w-1;x++){
    const i=y*w+x,a=edge(original,i),b=edge(edited,i)
    if(!a&&!b)continue
    const both=a&&b,src=a&&(!both||(x+y)%2===0),j=i*4
    pixels[j]=src?34:251;pixels[j+1]=src?211:151;pixels[j+2]=src?238:33;pixels[j+3]=255;marked++
  }
  if(marked<100)return
  return {width:w,height:h,pixels}
}

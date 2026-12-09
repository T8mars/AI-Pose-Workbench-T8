export type ContactPoint = { x: number; y: number }
export type ContactCrop = { left: number; top: number; width: number; height: number }
export type MaskedContactAudit = {
  width: number; height: number; matte: Uint8Array; crop: ContactCrop
  edited: number; outside: number; insideChanged: number; outsideChanged: number
}

export function auditMaskedContact(width:number,height:number,before:Uint8ClampedArray,after:Uint8ClampedArray,mask:Uint8ClampedArray):MaskedContactAudit {
  const n=width*height
  if (!Number.isInteger(width)||!Number.isInteger(height)||width<64||height<64||width>4096||height>4096||n>8_000_000||
      [before,after,mask].some(x=>!(x instanceof Uint8ClampedArray)||x.length!==n*4)) throw new Error('invalid-contact-raster')
  const matte=new Uint8Array(n)
  let left=width,top=height,right=-1,bottom=-1,edited=0,insideChanged=0,outsideChanged=0
  for(let i=0;i<n;i++){
    const p=i*4,m=mask[p]
    if(mask[p+1]!==m||mask[p+2]!==m||mask[p+3]!==255)throw new Error('invalid-contact-matte')
    const different=before[p]!==after[p]||before[p+1]!==after[p+1]||before[p+2]!==after[p+2]||before[p+3]!==after[p+3]
    if (!m){if(different)outsideChanged++;continue}
    matte[i]=m;edited++;if(different)insideChanged++
    const x=i%width,y=Math.floor(i/width)
    if(x<left)left=x;if(x>right)right=x;if(y<top)top=y;if(y>bottom)bottom=y
  }
  if(!edited||edited===n)throw new Error('missing-contact-scope')
  const pad=Math.max(12,Math.ceil(Math.max(right-left,bottom-top)*.12))
  const x=Math.max(0,left-pad),y=Math.max(0,top-pad)
  return {width,height,matte,crop:{left:x,top:y,width:Math.min(width,right+1+pad)-x,height:Math.min(height,bottom+1+pad)-y},
    edited,outside:n-edited,insideChanged,outsideChanged}
}

export type ContactCoverage = 'core'|'feather'|'retained'
export type MarkedContactPoint = ContactPoint & { scope?: 'selected'|'retained' }

export function contactCoverageAt(audit:MaskedContactAudit,{x,y}:ContactPoint):ContactCoverage|undefined {
  if(!Number.isInteger(x)||!Number.isInteger(y)||x<0||y<0||x>=audit.width||y>=audit.height) return
  const value=audit.matte[y*audit.width+x]
  return value===0?'retained':value===255?'core':'feather'
}

export function contactPointEligible(audit:MaskedContactAudit,points:readonly ContactPoint[],at:MarkedContactPoint) {
  const coverage=contactCoverageAt(audit,at)
  return !!coverage&&(at.scope==='retained'?coverage==='retained':coverage!=='retained')&&
    points.every(p=>(p.x-at.x)**2+(p.y-at.y)**2>=25)
}

export function mayExportContact(audit: MaskedContactAudit|undefined, expected:number, marks:readonly MarkedContactPoint[],
    compared: boolean, connected:boolean, contact:boolean, confirmedOccluded=false) {
  if(!audit||audit.outsideChanged!==0||audit.insideChanged===0||!compared||!connected||!contact||
      !Number.isInteger(expected)||expected<0||expected>5||marks.length!==expected)return false
  if(expected===0)return confirmedOccluded
  return marks.every((at,i)=>contactPointEligible(audit,marks.slice(0,i),at))
}

/** A saved outer matte is immutable authority. Imported work copies may only be stricter. */
export function assertContactSubmask(audit:MaskedContactAudit, matte:Uint8Array) {
  if(!(matte instanceof Uint8Array)||matte.length!==audit.width*audit.height||matte.length!==audit.matte.length)
    throw new Error('invalid-contact-submask')
  if(matte.some((v,i)=>v>audit.matte[i]))throw new Error('contact-submask-exceeds-original')
}

/** Local choice only: add a soft disk bounded by the saved matte and explicit locks. */
export function restoreContactSubmask(audit:MaskedContactAudit, work:Uint8Array, locked:Uint8Array|undefined, at:ContactPoint, radius:number) {
  assertContactSubmask(audit,work)
  if(locked && (!(locked instanceof Uint8Array)||locked.length!==work.length))throw new Error('invalid-contact-lock')
  if(!Number.isInteger(radius)||radius<4||radius>24)throw new Error('invalid-contact-radius')
  const allowed=contactCoverageAt(audit,at)
  if(!allowed||allowed==='retained'||locked?.[at.y*audit.width+at.x])
    return {matte:work,changed:0,blocked:true}
  const matte=new Uint8Array(work)
  let changed=0
  for(let y=Math.max(0,at.y-radius);y<=Math.min(audit.height-1,at.y+radius);y++) {
    for(let x=Math.max(0,at.x-radius);x<=Math.min(audit.width-1,at.x+radius);x++){
      const i=y*audit.width+x
      if(!audit.matte[i]||locked?.[i])continue
      const factor=Math.max(0,Math.min(1,(radius-Math.hypot(x-at.x,y-at.y))/3))
      const next=Math.round(audit.matte[i]*factor)
      if(next>matte[i]){matte[i]=next;changed++}
    }
  }
  return {matte:changed?matte:work,changed,blocked:false}
}


/** QA-only boundary operation. This never retrieves or generates images.
 * Use a same-canvas, already-reviewed donor and a separate explicit selection.
 * A saved zero matte is not authorization: only chosen boundary pixels can
 * become eligible, and the independent hard guard always takes precedence.
 */
export type ReviewedBackgroundEdgeInput = {
  width: number
  height: number
  base: Uint8ClampedArray
  candidate: Uint8ClampedArray
  originalMask: Uint8Array
  approval: Uint8Array
  guard: Uint8Array
}

type Bounds = { left:number; top:number; right:number; bottom:number }
export type BackgroundEdgeEvidence = {
  status:'supported'|'insufficient'|'different-reference'|'no-change'
  proposedPixels:number
  supportTiles:number
  divergentQuadrants:number
}

export type BackgroundEdgePreview = {
  id: symbol
  /** Display-only, detached copy. Do not save this; use explicit resolve. */
  pixels: Uint8ClampedArray
  changedPixels: number
  changesOnPreviouslyProtectedSide: number
  excluded: { hardGuard:number; awayFromBoundary:number; uncertainAlpha:number }
  bounds?: Bounds
  evidence?: BackgroundEdgeEvidence
}

export const BACKGROUND_EDGE_REVIEW_RADIUS = 8
const MAX_REVIEW_AREA = 50_000
const MAX_IMAGE_PIXELS = 8_000_000
const offsets = Array.from({length:2*BACKGROUND_EDGE_REVIEW_RADIUS+1},(_,i)=>i-BACKGROUND_EDGE_REVIEW_RADIUS)
const disc=offsets.flatMap(dy=>offsets.filter(dx=>dx*dx+dy*dy<=BACKGROUND_EDGE_REVIEW_RADIUS**2 && (dx!==0||dy!==0)).map(dx=>[dx,dy] as const))

function checked(input:ReviewedBackgroundEdgeInput) {
  const {width,height,base,candidate,originalMask,approval,guard}=input
  const size=width*height
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width<64 || height<64 ||
      width>4096 || height>4096 || size>MAX_IMAGE_PIXELS ||
      !(base instanceof Uint8ClampedArray) || !(candidate instanceof Uint8ClampedArray) ||
      !(originalMask instanceof Uint8Array) || !(approval instanceof Uint8Array) || !(guard instanceof Uint8Array) ||
      base.length!==4*size || candidate.length!==4*size || originalMask.length!==size ||
      approval.length!==size || guard.length!==size) throw new Error('invalid-edge-review-raster')
  const limit=Math.min(MAX_REVIEW_AREA,Math.ceil(.10*size))
  let requested=0
  for (const value of approval) if (value && ++requested>limit) throw new Error('edge-review-selection-too-large')
}

function acrossBoundary(mask:Uint8Array,width:number,height:number,x:number,y:number,current:boolean) {
  for (const [dx,dy] of disc) {
    const nx=x+dx,ny=y+dy
    if (nx<0||ny<0||nx>=width||ny>=height) continue
    if ((mask[ny*width+nx]!==0)!==current) return true
  }
  return false
}

function rgbDeltaSquared(a:Uint8ClampedArray,b:Uint8ClampedArray,k:number) {
  const r=a[k]-b[k],g=a[k+1]-b[k+1],blue=a[k+2]-b[k+2]
  return .2126*r*r+.7152*g*g+.0722*blue*blue
}

function reviewEvidence(input:ReviewedBackgroundEdgeInput,result:Uint8ClampedArray,proposedPixels:number):BackgroundEdgeEvidence {
  const {base,candidate,approval,guard,width,height}=input
  const longSide=Math.max(width,height)
  // Disjoint 4px-equivalent witness cells; a few large deltas or very faint
  // texture-wide changes alone cannot admit a patch.
  const edgeCell=Math.max(2,Math.ceil(longSide/128))
  const tileCols=Math.ceil(width/edgeCell)
  const pixelsPerWitness=Math.max(2,Math.ceil(edgeCell*edgeCell/8))
  const tiles=new Uint16Array(tileCols*Math.ceil(height/edgeCell))
  const outside=new Uint32Array(4), foreign=new Uint32Array(4)
  const anchorStep=Math.max(1,Math.floor(longSide/480))
  let cleanGuard=0,foreignGuard=0
  for(let y=0;y<height;y++) for(let x=0;x<width;x++) {
    const i=y*width+x,k=4*i
    if (approval[i]) {
      if (!guard[i]&&base[k+3]>=248&&rgbDeltaSquared(base,result,k)>=64) {
        const tile=Math.floor(y/edgeCell)*tileCols+Math.floor(x/edgeCell)
        if (tiles[tile]<pixelsPerWitness) tiles[tile]++
      }
      continue
    }
    if (x%anchorStep||y%anchorStep||base[k+3]<248) continue
    // Changes elsewhere are evidence against the donor, not an excuse to align
    // or overwrite anything outside the authorized edge.
    const quadrant=Number(x>=width/2)+2*Number(y>=height/2)
    outside[quadrant]++
    if(guard[i])cleanGuard++
    if(candidate[k+3]<236||rgbDeltaSquared(base,candidate,k)>=32**2){
      foreign[quadrant]++
      if(guard[i])foreignGuard++
    }
  }
  const supportTiles=tiles.reduce((n,count)=>n+Number(count>=pixelsPerWitness),0)
  const divergentQuadrants=foreign.reduce((n,count,i)=>n+Number(count>=24&&outside[i]>=128&&count/outside[i]>=.08),0)
  const status=divergentQuadrants>=2||(foreignGuard>=32&&foreignGuard/cleanGuard>=.15)
    ? 'different-reference'
    : proposedPixels===0 ? 'no-change' : supportTiles<12 ? 'insufficient' : 'supported'
  return {status,proposedPixels,supportTiles,divergentQuadrants}
}

type Snapshot = { id:symbol; base:Uint8ClampedArray; result:Uint8ClampedArray; mayAdopt:boolean }
export function createBackgroundEdgeReview({requireEvidence=false}:{requireEvidence?:boolean}={}) {
  let latest: Snapshot | undefined
  return {
    preview(input:ReviewedBackgroundEdgeInput): BackgroundEdgePreview {
      // Any new attempt, including invalid input, retires the prior token.
      latest=undefined
      checked(input)
      const {width,height,base,candidate,originalMask,approval,guard}=input
      const frozen=new Uint8ClampedArray(base)
      const result=new Uint8ClampedArray(frozen)
      let changedPixels=0,changesOnPreviouslyProtectedSide=0
      const excluded={hardGuard:0,awayFromBoundary:0,uncertainAlpha:0}
      let bounds:Bounds|undefined
      for(let i=0;i<approval.length;i++){
        if (!approval[i]) continue
        if (guard[i]) {excluded.hardGuard++; continue}
        const at=i*4,x=i%width,y=Math.floor(i/width)
        if (frozen[at+3]===0 || candidate[at+3]<248) {excluded.uncertainAlpha++; continue}
        const edited=originalMask[i]!==0
        if (!acrossBoundary(originalMask,width,height,x,y,edited)) {excluded.awayFromBoundary++; continue}
        if (frozen[at]===candidate[at] && frozen[at+1]===candidate[at+1] && frozen[at+2]===candidate[at+2]) continue
        result[at]=candidate[at]; result[at+1]=candidate[at+1]; result[at+2]=candidate[at+2]
        changedPixels++; if (!edited) changesOnPreviouslyProtectedSide++
        bounds=bounds?{left:Math.min(x,bounds.left),top:Math.min(y,bounds.top),right:Math.max(x,bounds.right),bottom:Math.max(y,bounds.bottom)}
          : {left:x,top:y,right:x,bottom:y}
      }
      const evidence=requireEvidence?reviewEvidence(input,result,changedPixels):undefined
      const mayAdopt=!evidence||evidence.status==='supported'
      if (!mayAdopt) {
        result.set(frozen)
        changedPixels=0;changesOnPreviouslyProtectedSide=0;bounds=undefined
      }
      const id=Symbol('background-edge-review')
      latest={id,base:frozen,result,mayAdopt}
      return {id,pixels:new Uint8ClampedArray(result),changedPixels,changesOnPreviouslyProtectedSide,excluded,bounds,evidence}
    },
    hasPendingPreview() { return Boolean(latest) },
    discard() { latest=undefined },
    /** Only the active preview token can yield a detached result. */
    resolve(id:symbol, decision:'keep'|'adopt') {
      if (!latest || latest.id!==id) throw new Error('edge-review-preview-expired')
      if (decision!=='keep'&&decision!=='adopt') throw new Error('edge-review-decision-required')
      const snapshot=latest
      latest=undefined
      if (decision==='adopt'&&!snapshot.mayAdopt) throw new Error('edge-review-evidence-required')
      return decision==='keep'?snapshot.base:snapshot.result
    },
  }
}

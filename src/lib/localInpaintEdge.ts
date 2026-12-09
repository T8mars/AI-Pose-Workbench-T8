export const RETOUCH_EDGE_LIMIT=6
export const RETOUCH_EDGE_TILE_RADIUS=86
export const RETOUCH_EDGE_PICKS=12

export interface RetouchEdgePatch {
 left:number;top:number;width:number;height:number;bits:Uint8Array;count:number
}
const hit=(bits:Uint8Array,i:number)=>Boolean(bits[i>>3]&(1<<(i&7)))
export const retouchPatchHas=hit

/**
 * Propose one locally connected patch of similar original color, never beyond
 * limit source pixels from the *manually edited* contour. Current refinement
 * is separate from the core so successive suggestions cannot creep outward.
 */
export function proposeRetouchEdge({
 rgba,core,editable,guard,width,height,seedX,seedY,limit,tolerance=27,
}:{rgba:Uint8ClampedArray;core:Uint8Array;editable:Uint8Array;guard:Uint8Array;
  width:number;height:number;seedX:number;seedY:number;limit:number;tolerance?:number}) {
 const n=width*height
 if(![width,height,seedX,seedY,limit,tolerance].every(Number.isInteger)||width<1||height<1||
   width>2*RETOUCH_EDGE_TILE_RADIUS+1||height>2*RETOUCH_EDGE_TILE_RADIUS+1||
   seedX<0||seedY<0||seedX>=width||seedY>=height||limit<1||limit>RETOUCH_EDGE_LIMIT||tolerance<8||tolerance>42||
   rgba.length!==n*4||core.length!==n||editable.length!==n||guard.length!==n)throw new Error('invalid-retouch-edge')
 const dist=new Uint8Array(n)
 for(let i=0;i<n;i++)dist[i]=core[i]?0:limit+1
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=y*width+x
  if(x)dist[i]=Math.min(dist[i],dist[i-1]+1)
  if(y)dist[i]=Math.min(dist[i],dist[i-width]+1)
 }
 for(let y=height-1;y>=0;y--)for(let x=width-1;x>=0;x--){
  const i=y*width+x
  if(x+1<width)dist[i]=Math.min(dist[i],dist[i+1]+1)
  if(y+1<height)dist[i]=Math.min(dist[i],dist[i+width]+1)
 }
 const seed=(seedY*width+seedX)*4
 const mask=new Uint8Array(Math.ceil(n/8))
 if(rgba[seed+3]<240)return {bits:mask,count:0}
 const cell=(i:number)=>!editable[i]&&!guard[i]&&dist[i]>0&&dist[i]<=limit&&rgba[i*4+3]>=240&&
  Math.max(Math.abs(rgba[i*4]-rgba[seed]),Math.abs(rgba[i*4+1]-rgba[seed+1]),Math.abs(rgba[i*4+2]-rgba[seed+2]))<=tolerance
 let first=-1,closest=5
 for(let y=Math.max(0,seedY-2);y<=Math.min(height-1,seedY+2);y++)for(let x=Math.max(0,seedX-2);x<=Math.min(width-1,seedX+2);x++){
  const d=(x-seedX)**2+(y-seedY)**2,at=y*width+x
  if(d<closest&&cell(at)){first=at;closest=d}
 }
 if(first<0)return {bits:mask,count:0}
 const queue=new Uint32Array(n)
 let next=0,read=0
 function offer(i:number){if(!hit(mask,i)&&cell(i)){mask[i>>3]|=1<<(i&7);queue[next++]=i}}
 offer(first)
 while(read<next){
  const i=queue[read++],x=i%width
  if(x)offer(i-1)
  if(x+1<width)offer(i+1)
  if(i>=width)offer(i-width)
  if(i+width<n)offer(i+width)
 }
 return {bits:mask,count:next}
}

export type Output = 'model' | 'depth' | 'skeleton'
export type PoseFrameId = '4:5' | '1:1' | '2:3' | '9:16'
export type PoseFrame = {id:PoseFrameId;width:number;height:number}
export type PoseOutputSettings={frame:PoseFrameId;fit:boolean}

type ProjectedBounds={left:number|null;right:number|null;bottom:number|null;top:number|null;clipped:boolean;planes:boolean}
type CaptureCamera = {type:'perspective';position:number[];target:number[];zoom:number;fov:number;aspect:number;near:number;far:number;projection:number[];worldInverse:number[]}
export type PoseCaptureBundle={
  images:Partial<Record<Output,string>>; frame:PoseFrame; angle:string; fit:boolean; adjusted:boolean;clipped:boolean
  bounds:ProjectedBounds;originalBounds:ProjectedBounds;camera:CaptureCamera
  depth:{min:number;max:number;encoding:'relative-camera-distance-near-bright';background:number;minForeground:number;maxForeground:number}
  landmarks?:Record<string,[number,number]>
}

export function poseOutputOptions(value:unknown):PoseOutputSettings {
  if (!value || typeof value!=='object') return {frame:'4:5',fit:true}
  const row=value as Partial<PoseOutputSettings>
  return {
    frame: row.frame==='1:1'||row.frame==='2:3'||row.frame==='9:16'?row.frame:'4:5',
    fit: row.fit!==false,
  }
}

export function posePngByteDimensions(bytes:Uint8Array) {
  if(bytes.length<33||[137,80,78,71,13,10,26,10].some((expected,i)=>bytes[i]!==expected)||
      bytes[8]!==0||bytes[9]!==0||bytes[10]!==0||bytes[11]!==13||bytes[12]!==73||bytes[13]!==72||bytes[14]!==68||bytes[15]!==82){
    throw new Error('导出的参考图不是有效的 PNG。')
  }
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const width=view.getUint32(16),height=view.getUint32(20)
  if(!width||!height||width>2048||height>2048)throw new Error('导出的参考图尺寸无效。')
  return {width,height}
}

const prefix='data:image/png;base64,'
function checkedPrefix(url:string){
  if(typeof url!=='string'||!url.startsWith(prefix)||url.length>18*1024*1024)throw new Error('导出的参考图不是有效的 PNG。')
}
export function posePngDimensions(url:string) {
  checkedPrefix(url)
  return posePngByteDimensions(Uint8Array.from(atob(url.slice(prefix.length,prefix.length+48)),c=>c.charCodeAt(0)))
}
export function validatePosePng(url:string,frame:{width:number;height:number}) {
  const size=posePngDimensions(url)
  if(size.width!==frame.width||size.height!==frame.height)throw new Error('参考图像素尺寸与选定画幅不一致。')
  return size
}

const fileNames:Record<Output,string>={model:'gray-model.png',depth:'relative-depth.png',skeleton:'skeleton.png'}

export async function packagePoseOutputs(bundle:PoseCaptureBundle) {
  const {images,frame,...geometry}=bundle
  const files:Record<string,Uint8Array>={}
  const roles:Partial<Record<Output,{file:string; sha256:string; bytes:number}>>={}
  for(const role of Object.keys(fileNames) as Output[]){
    const url=images[role]
    if(!url)continue
    validatePosePng(url,frame)
    const raw=Uint8Array.from(atob(url.slice(prefix.length)),c=>c.charCodeAt(0))
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',raw))
    const file=fileNames[role]
    files[file]=raw;roles[role]={file,bytes:raw.byteLength,sha256:Array.from(digest,x=>x.toString(16).padStart(2,'0')).join('')}
  }
  if(!roles.model||!roles.depth)throw new Error('三通道包缺少灰模或深度图。')
  const manifest={
    schema:1,kind:'t8-pose-render-channels',frame, files:roles,...geometry,
    units:'Depth is relative to this rendered camera and scene, not a measured real-world distance.',
  }
  files['manifest.json']=new TextEncoder().encode(JSON.stringify(manifest,null,2)+'\n')
  const {zipSync}=await import('fflate')
  return new Uint8Array(zipSync(files,{level:0}))
}

export function poseBundleFilename(name:string,frame:PoseFrameId) {
  const safe=Array.from(name.trim().replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g,'_')).slice(0,48).join('').replace(/[ .]+$/,'')
  return 'T8-3D-'+(safe||'姿势')+'-'+frame.replace(':','x')+'-同机位.zip'
}

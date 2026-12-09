import {useEffect,useRef,useState} from 'react'
import {poseProjectFilename,type PoseProject} from '@/lib/pose3dProject'

export function downloadLocalBlob(blob:Blob,name:string){
 const url=URL.createObjectURL(blob)
 const a=document.createElement('a')
 a.href=url;a.download=name
 document.body.append(a);a.click();a.remove()
 setTimeout(()=>URL.revokeObjectURL(url),4000)
}
export function Pose3DProjectPanel({busy,enabled,importEnabled,external,review,canLocate,onChoose,onExport,onOpen,onLocate,onDismiss}:{
 busy:boolean;enabled:boolean;importEnabled:boolean;external:boolean;review:PoseProject|null
 canLocate:boolean;onChoose:(file:File)=>void;onExport:(include:boolean)=>void;onOpen:()=>void;onLocate:(file:File)=>void;onDismiss:()=>void
}){
 const picker=useRef<HTMLInputElement>(null),locatePicker=useRef<HTMLInputElement>(null)
 const [include,setInclude]=useState(false)
 const [image,setImage]=useState<{snapshot:Blob;url:string}|null>(null)
 const snapshot=review?.snapshot
 useEffect(()=>{
  if(!snapshot)return
  const url=URL.createObjectURL(snapshot)
  setImage({snapshot,url})
  return ()=>URL.revokeObjectURL(url)
 },[snapshot])
 return <fieldset disabled={busy}><legend>可编辑工程</legend>
  <small>工程 ZIP 保存骨骼、锁点、道具、两套机位和输出设置；普通 PNG 或多通道 ZIP 只有成图，不能恢复编辑。</small>
  {external&&<label><input type="checkbox" checked={include} onChange={e=>setInclude(e.target.checked)}/> 将源 GLB / VRM 放入工程包</label>}
  {external&&<small>{include?'接收者能拿到原模型文件，请先确认有权分享。':'不附模型时，请保留原 GLB / VRM；重新摆姿需要指纹完全相同的文件。'}</small>}
  <div className="p3d-row">
   <input hidden ref={picker} type="file" accept=".zip,application/zip" aria-label="选择可编辑工程 ZIP" onChange={e=>{const item=e.target.files?.[0];e.target.value='';if(item)onChoose(item)}}/>
   <button type="button" disabled={!importEnabled} onClick={()=>picker.current?.click()}>导入工程 ZIP</button>
   <button type="button" disabled={!enabled} onClick={()=>onExport(external&&include)}>导出可编辑工程 ZIP</button>
  </div>
  {review&&<section className="p3d-project-review" aria-label="工程导入预览">
   <strong>{review.title}</strong>
   {image&&image.snapshot===snapshot&&<img alt="工程灰模快照" src={image.url}/>}
   <small>{review.width} × {review.height} · {review.reason??'可打开继续编辑，不会自动加入图库或覆盖当前配方。'}</small>
   {review.editor&&<small>{({builtin:'内置人体（需匹配模型指纹）',embedded:'附带源模型',local:'使用本机已有的同指纹模型'})[review.editor.model.kind]}</small>}
   <div className="p3d-row">
    {review.editor&&!canLocate&&<button type="button" onClick={onOpen}>打开可编辑工程</button>}
    {canLocate&&<><input hidden ref={locatePicker} type="file" accept=".glb,.vrm,model/gltf-binary" aria-label="验证工程原始模型" onChange={e=>{const item=e.target.files?.[0];e.target.value='';if(item)onLocate(item)}}/>
     <button type="button" onClick={()=>locatePicker.current?.click()}>选择完全相同的源模型</button></>}
    <button type="button" onClick={()=>downloadLocalBlob(review.snapshot,poseProjectFilename(review.title,'png'))}>另存 PNG 快照</button>
    <button type="button" onClick={onDismiss}>关闭工程预览</button>
   </div>
  </section>}
 </fieldset>
}

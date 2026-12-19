import { useRef, useState, type PointerEvent } from 'react'
import type { PoseItem } from '@/types/gallery'
import { ScanFace } from 'lucide-react'
import { useStudio } from '@/store/studioStore'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle,DialogTrigger } from '@/components/ui/dialog'
import { recipeIsPrivate } from '@/lib/manualPrivacy'
import { toast } from '@/lib/notifications'
import { referenceImageUrl } from '@/lib/recipeImages'

type Position={x:number;y:number}
type Area=Position&{width:number;height:number}
function rectangle(a:Position,b:Position):Area{
  return {x:Math.min(a.x,b.x),y:Math.min(a.y,b.y),width:Math.abs(a.x-b.x),height:Math.abs(a.y-b.y)}
}

/** Non-destructive editor for a user-provided reference. Only the derived copy goes into the pose slot. */
export function PoseIdentityGuard(){
  const { recipe, privacyMarks, privacyReady, photoLocks }=useStudio()
  const pose=recipe.pose
  if(!pose||pose.source!=='upload'||pose.pose3dSceneId||!privacyReady||recipeIsPrivate(recipe,privacyMarks)||!/^data:image\/(?:png|webp|jpeg|jpg);base64,/i.test(pose.原图))return null
  return <GuardEditor key={pose.id + ':' + photoLocks.pose} pose={pose} />
}

function GuardEditor({pose}:{pose:PoseItem}){
  const { setPose, photoLocks }=useStudio()
  const [editing,setEditing]=useState<PoseItem|null>(null)
  const open=editing===pose
  const setOpen=(next:boolean)=>setEditing(next?pose:null)
  const [boxes,setBoxes]=useState<Area[]>([])
  const [preview,setPreview]=useState<Area|null>(null)
  const anchor=useRef<(Position & { pointerId:number })|null>(null)
  const image=useRef<HTMLImageElement>(null)
  function point(e:PointerEvent<HTMLDivElement>){
    const b=e.currentTarget.getBoundingClientRect()
    const bound=(v:number)=>Math.max(0,Math.min(1,v))
    return {x:bound((e.clientX-b.x)/b.width),y:bound((e.clientY-b.y)/b.height)}
  }
  const apply=()=>{
    const source=image.current
    if(!open||!source?.naturalWidth||!boxes.length||photoLocks.pose||anchor.current)return
    const canvas=document.createElement('canvas')
    const ratio=Math.min(1,3072/Math.max(source.naturalHeight,source.naturalWidth))
    const w=canvas.width=Math.max(1,Math.round(source.naturalWidth*ratio))
    const h=canvas.height=Math.max(1,Math.round(source.naturalHeight*ratio))
    const ctx=canvas.getContext('2d')
    if(!ctx){toast.error('无法生成姿势副本');return}
    ctx.drawImage(source,0,0,w,h)
    ctx.fillStyle='#94999b'
    for(const b of boxes)ctx.fillRect(Math.floor(b.x*w),Math.floor(b.y*h),Math.ceil(b.width*w)+1,Math.ceil(b.height*h)+1)
    const src=canvas.toDataURL('image/webp',.96)
    if(!src.startsWith('data:image/')){toast.error('无法生成姿势副本');return}
    const changed=setPose({...pose,id:crypto.randomUUID(),姿势名称:'仅参考动作 · 已遮挡',检索:'仅参考动作',缩略图:src,原图:src,useDepth:false})
    if(changed!==false)setOpen(false)
  }
  return <Dialog open={open} onOpenChange={v=>{setOpen(v);setBoxes([]);setPreview(null);anchor.current=null}}>
    <DialogTrigger asChild><Button size="sm" type="button" variant="outline" disabled={photoLocks.pose}><ScanFace/>遮挡姿势图人脸</Button></DialogTrigger>
    <DialogContent className="max-h-[94dvh] grid-cols-[minmax(0,1fr)] gap-3 overflow-y-auto px-4 sm:max-w-xl">
      <DialogTitle>只取动作 · 遮挡无关人物特征</DialogTitle>
      <DialogDescription>在姿势图上拖出灰框，保留肢体、轮廓和动作。只替换本次姿势参考，不覆盖图库原图、不上传。</DialogDescription>
      <div className="relative mx-auto w-fit touch-none select-none overflow-hidden rounded-lg cursor-crosshair"
        onPointerDown={e=>{
          if(!e.isPrimary || e.button!==0 || anchor.current || !image.current?.naturalWidth)return
          e.currentTarget.setPointerCapture(e.pointerId)
          anchor.current={...point(e),pointerId:e.pointerId}
        }}
        onPointerMove={e=>{if(anchor.current?.pointerId===e.pointerId)setPreview(rectangle(anchor.current,point(e)))}}
        onLostPointerCapture={e=>{if(anchor.current?.pointerId===e.pointerId){anchor.current=null;setPreview(null)}}}
        onPointerCancel={e=>{if(anchor.current?.pointerId===e.pointerId){anchor.current=null;setPreview(null)}}}
        onPointerUp={e=>{
          if(anchor.current?.pointerId!==e.pointerId)return
          const box=rectangle(anchor.current,point(e))
          if(box.width>.005 && box.height>.005)setBoxes(prev=>[...prev,box])
          anchor.current=null;setPreview(null)
        }}>
        <img ref={image} className="pointer-events-none block max-h-[55dvh] max-w-full" draggable={false} alt="待遮挡的姿势参考" src={referenceImageUrl(pose.原图)}
          onError={()=>{toast.error('姿势参考无法读取，请重新选择');setOpen(false)}}/>
        {[...boxes,...preview?[preview]:[]].map((box,i)=><div key={i} className="pointer-events-none absolute bg-[#94999b]" style={{left:box.x*100+'%',top:box.y*100+'%',width:box.width*100+'%',height:box.height*100+'%'}}/>)}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <DialogClose asChild><Button size="sm" type="button" variant="ghost">取消</Button></DialogClose>
        <Button type="button" size="sm" variant="outline" disabled={!boxes.length} onClick={()=>setBoxes(boxes.slice(0,-1))}>撤销遮挡</Button>
        <Button type="button" size="sm" disabled={!boxes.length||photoLocks.pose} onClick={apply}>使用遮挡副本</Button></div>
    </DialogContent>
  </Dialog>
}

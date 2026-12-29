import { useLayoutEffect, useRef, useState } from 'react'
import { protectDismissal } from '@/lib/dismissal'
import { t } from '@/i18n'
import type { ArmPreview, ArmSide, ArmView, Rig } from '@/lib/pose3dSession'

const directions:ArmView[]=['当前方向','正面','斜侧','左侧','右侧','背面','俯视']

/** Comparison only. The parent commits one reversible edit after a second
 * live rig check. Do not place preview frames or scene state into storage. */
export function Pose3DArmPanel({rig,side,preset,edit,say}:{
  rig:Rig
  side:ArmSide
  preset:{id:string;name:string}
  edit:(run:(r:Rig)=>void)=>void
  say:(message:string)=>void
}) {
  const [preview,setPreview]=useState<(ArmPreview & {view:ArmView})|null>(null)
  const [large,setLarge]=useState<number|null>(null)
  const modal=useRef<HTMLDialogElement>(null)
  const open=preview!==null
  const label=side==='l'?t('只借左臂'):t('只借右臂')

  useLayoutEffect(()=>{
    if(!open)return
    const dialog=modal.current!
    dialog.showModal()
    return ()=>{dialog.close();rig.cancelArm()}
  },[open,rig])

  function close(){
    rig.cancelArm()
    setLarge(null)
    setPreview(null)
  }
  function show(view:ArmView){
    try{setPreview({...rig.previewArm(side,preset.id,view),view})}
    catch(error){close();say(t('预览未完成：{error}',{error:error instanceof Error?error.message:String(error)}))}
  }
  function adopt(){
    if(!preview||preview.warnings.length)return
    edit(r=>{
      r.acceptArm(side,preset.id)
      say(t('已采用「{preset}」的{arm}，其余关节和机位未变。可撤销。',{
        preset:preset.name,arm:side==='l'?t('左臂'):t('右臂'),
      }))
    })
    close()
  }
  return <>
    <button type="button" className="arm-trigger" aria-haspopup="dialog" onClick={()=>show('当前方向')}>{label}</button>
    {preview&&<dialog ref={modal} className="arm-modal" aria-labelledby="arm-title"
      onKeyDown={event=>event.stopPropagation()}
      onCancel={event=>{event.stopPropagation();event.preventDefault();close()}}>
      <div className="arm-body">
        <h3 id="arm-title">{label} · {preset.name}</h3>
        <div className="p3d-row" role="group" aria-label={t('预览方向')}>
          {directions.map(view=><button key={view} type="button" className={preview.view===view?'on':''}
            aria-pressed={preview.view===view} onClick={()=>{if(preview.view!==view)show(view)}}>{t(view)}</button>)}
        </div>
        <div className={'arm-compare'+(large===null?'':' arm-large')}>
          {[t('原动作'),label,t('整套预设')].map((text,i)=>
            <button key={i} type="button" aria-pressed={large===i} hidden={large!==null&&large!==i}
              aria-label={large===null?t('放大：{name}',{name:text}):t('返回三图对比')}
              onClick={()=>setLarge(large===null?i:null)}>
              <img alt={text} src={preview.images[i]}/>
              <span>{text}{large!==null?' · '+t('返回三图对比'):''}</span>
            </button>)}
        </div>
        <p>{preview.warnings.length?t('仅供对比，未更改当前动作。'):t('手腕移动约 {mm} 毫米 · 只借手臂保留 {count} 个固定点。',{
          mm:Math.round(preview.shift*1000),count:preview.kept,
        })}</p>
        {preview.warnings.length>0&&<div role="alert">
          {preview.warnings.map(w=><p key={w}>{t(w)}</p>)}
        </div>}
        <small>{t('点击图片放大。请复查肩肘、手指和道具接触，自动检查不能保证动作自然。')}</small>
      </div>
      <footer>
        <button type="button" onClick={e=>{protectDismissal(e.nativeEvent);close()}}>{t('取消')}</button>
        <button type="button" className="primary" onClick={e=>{protectDismissal(e.nativeEvent);adopt()}} disabled={!!preview.warnings.length}>
          {side==='l'?t('采用左臂'):t('采用右臂')}
        </button>
      </footer>
    </dialog>}
  </>
}

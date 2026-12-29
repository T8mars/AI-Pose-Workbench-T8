import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { compactRounds } from '@/lib/shotBatch'
import type { Series } from '@/lib/photoSeries'
import { differentShots,sameBase,type Checkpoint } from '@/lib/shotRecovery'
import type { useShotRecovery } from './useShotRecovery'

export function ShotRecovery({checkpoint,base,shelf,safe,canLoad,resume,empty}:{
  checkpoint:ReturnType<typeof useShotRecovery>;base:string;shelf:Series[];safe:boolean;canLoad:boolean
  resume:(p:Checkpoint)=>void;empty:boolean
}){
  const {point,off,discard,toggle}=checkpoint
  const c=point?.card
  const saved=shelf.find(s=>(s.planId??s.id)===c?.planId)
  const changes=point&&saved?differentShots(point,saved):[]
  const edited=saved?changes.length:c?.rows.filter(r=>r.shot).length||0
  const matches=point&&sameBase(point,base)
  return <div className="text-xs">
    {!!c&&point&&empty&&(!point.restricted||!safe)&&<div className="mb-2 rounded-lg border border-teal-600/30 bg-teal-500/5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto font-semibold">{t('上次计划 · {n} 轮',{n:c.rows.length})}{edited>0&&' · '+t('改过 {n} 镜',{n:edited})}</p>
        <Button size="sm" disabled={!matches||!canLoad} onClick={()=>resume(point)}>{t('继续上次')}</Button>
      </div>
      {!matches&&<p className="mt-2">{t('请先恢复上次的合成台参考。')}</p>}
      <details className="mt-1 text-muted-foreground"><summary className="cursor-pointer">{new Date(c.date).toLocaleString()} · {t('查看差异')}</summary>
        <p className="mt-1 break-words">{changes.length?t('与系列卡不同：第 {n} 轮',{n:compactRounds(changes)}):
          saved?t('镜头与已存系列卡一致。'):t('这是本机临时记录，预览新计划会替换它。')}</p>
        {point.omitted&&<p>{t('手写内容或复核选项未保存，请重新检查并勾选。')}</p>}
        {point.filtered&&<p>{t('筛选文字未保存，重抽范围缩小到上次入选的素材。')}</p>}
        <Button variant="ghost" size="sm" onClick={()=>{if(window.confirm(t('清除本机恢复点？不删除系列卡和任务。')))discard()}}>{t('放弃上次')}</Button>
      </details>
    </div>}
    <details className="text-muted-foreground">
      <summary className="cursor-pointer">{off?t('本机自动保存已关闭'):t('自动保存镜头表 · 仅本机')}</summary>
      <p className="mt-1">{t('只保留最近一份普通排表，不保存图片、手写词、备注或密钥。长期保留请另存系列卡。')}</p>
      <Button variant="outline" size="sm" className="mt-2" onClick={()=>{
        if(off||window.confirm(t('关闭并清除本机恢复点？不删除系列卡和任务。')))toggle()
      }}>{off?t('开启自动保存'):t('关闭并清除')}</Button>
    </details>
  </div>
}

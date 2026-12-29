import { useEffect,useState } from 'react'
import type { PoseItem } from '@/types/gallery'
import { t } from '@/i18n'
import { changedSkipped,poseProblems,poseReviewInfo } from '@/lib/poseReview'
import { toast } from '@/lib/notifications'
import { Button } from '@/components/ui/button'

export function PoseReview({item,depth}:{item:PoseItem;depth:boolean}){
  const [issue,select]=useState<typeof poseProblems[number]>(depth?'深度异常':'手部')
  const [text,setText]=useState('')
  async function copy(){
    try{
      const row=poseReviewInfo(item,depth,issue)
      setText(row)
      await navigator.clipboard.writeText(row)
      toast.success(t('已复制问题信息，未上传。'))
    }catch{toast.error(t('未能复制，请手动选择信息。'))}
  }
  return <details className="text-xs">
    <summary className="cursor-pointer text-muted-foreground">{t('发现姿势问题？')}</summary>
    <div className="mt-2 flex items-center gap-2">
      <select className="min-w-0 flex-1 rounded-lg border bg-background p-1.5" aria-label={t('问题类型')} value={issue}
        onChange={e=>{select(e.target.value as typeof issue);setText('')}}>
        {poseProblems.map(k=><option key={k} value={k}>{t(k)}</option>)}
      </select>
      <Button variant="outline" size="sm" onClick={()=>void copy()}>{t('复制问题信息')}</Button>
    </div>
    {text&&<p className="mt-2 select-all break-all">{text}</p>}
  </details>
}
export function ChangedPose({item}:{item:PoseItem}){
  const [kind,set]=useState('')
  useEffect(()=>{
    let live=true
    void changedSkipped(item).then(result=>{if(live&&result)set(result)})
    return ()=>{live=false}
  },[item])
  return kind?<span className="block text-xs font-medium text-teal-700 dark:text-teal-300">
    {t('{kind}文件已更新，可复看。仍保持跳过。',{kind:t(kind)})}
  </span>:null
}

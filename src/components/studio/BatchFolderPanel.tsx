import { useRef, useState } from 'react'
import { FolderSurvey } from './FolderSurvey'
import { surveyText as tr } from '@/lib/photoSurveyLabels'
import { Button } from '@/components/ui/button'
import { t } from '@/i18n'
import { diskBlocked, folderKey } from '@/lib/batchDisk'
import type { SeedanceBatch } from '@/lib/seedanceBatch'
import type { GenerationHistoryItem } from '@/types/gallery'
import type { useSeedanceBatch } from '@/store/useSeedanceBatch'

export function BatchFolderPanel({batch,state,results,hidden}:{
  batch:SeedanceBatch; state:ReturnType<typeof useSeedanceBatch>
  results:(GenerationHistoryItem|undefined)[]; hidden:boolean
}) {
  const [survey,setSurvey]=useState(false)
  const [notice,setNotice]=useState('')
  const [busy,setBusy]=useState(false)
  const working=useRef(false)
  const folder=batch.folder
  if(!folder||hidden)return null
  const missing=batch.items.flatMap((item,i)=>diskBlocked(item)?[{item,i}]:[])
  const skipped=batch.items.filter(item=>item.disk==='excluded').length
  const saved=batch.items.filter(item=>item.disk==='saved').length
  const active=busy||!window.batchOutput
  async function run(work:()=>Promise<string>) {
    if(working.current)return
    working.current=true;setBusy(true);setNotice('')
    try{setNotice(await work())}
    catch{setNotice(t('文件夹操作未完成。请检查磁盘空间、原目录和原任务状态，不会重新生成。'))}
    finally{working.current=false;setBusy(false)}
  }
  return <section aria-label={t('本批成片目录')} className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-2 text-xs">
    <span>{t('已存到文件夹 {n}/{total}',{n:saved,total:batch.items.length})} · {folder.folder}</span>
    <Button size="xs" variant="outline" disabled={active} onClick={()=>void run(async()=>{
      const reply=await window.batchOutput!.reveal(folderKey(batch))
      if(!reply.ok)throw Error()
      return ''
    })}>{t('打开成片目录')}</Button>
    <Button size="xs" variant="outline" disabled={active} onClick={()=>void run(async()=>{
      const n=await state.checkFolder(batch.id)
      return t('原图校验通过 {n} 张。',{n})
    })}>{t('核对落盘')}</Button>
    {!!window.batchOutput?.catalog && !!window.batchOutput.picture && batch.items.some(item=>item.status==='done') &&
      <Button size="xs" disabled={busy} onClick={()=>setSurvey(true)}>{tr('从本批选片','Review saved batch','คัดภาพจากชุดนี้')}</Button>}
    {survey&&<FolderSurvey key={batch.id+folder.token} batch={batch} close={()=>setSurvey(false)}/>}
    {!window.batchOutput && <span>{t('请回到原桌面版核对。')}</span>}
    {skipped>0&&<span>{t('隐私或安全限制，未外存 {n} 张。',{n:skipped})}</span>}
    {busy&&<span role="status">{t('正在核对成片…')}</span>}
    {notice&&<span role="status" className="w-full">{notice}</span>}
    {missing.length>0&&<div className="max-h-36 w-full space-y-1 overflow-auto">
      <div className="font-medium text-amber-800 dark:text-amber-300">{t('待补存 {n} 张。补存不会发起新生成，也不会恢复新提交。',{n:missing.length})}</div>
      {missing.map(({item,i})=><div key={item.id} className="flex flex-wrap items-center gap-1">
        <span>#{i+1} · {item.disk==='full'?t('磁盘空间不足'):item.disk==='conflict'?t('文件冲突，未覆盖'):item.disk==='unavailable'?t('目录不可用'):t('尚未写入')}</span>
        {item.status==='done'&&<Button size="xs" variant="outline" disabled={active} onClick={()=>{
          if(!results[i]&&!window.confirm(t('历史原图已不在本机，是否按原编号联网查询并补存？不会重新提交生成。')))return
          void run(async()=>{await state.repairFolder(batch.id,item.id,results[i]);return t('补存完成。')})
        }}>{results[i]?t('从历史补存'):t('查原任务补存')}</Button>}
      </div>)}
    </div>}
  </section>
}

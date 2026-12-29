import { useLayoutEffect, useRef, useState } from 'react'
import { ShareCopies } from './ShareCopies'
import { t } from '@/i18n'
import { DownloadIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { passedVolumes, passedZip, type PassedFile } from '@/lib/passedPhotos'
import { surveyText as tr } from '@/lib/photoSurveyLabels'

export function PassedDownload({ files, disabled, verify, scope, checked=false, skipped }: {
  checked?: boolean
  skipped?: { private:number; unavailable:number; invalid:number }
  files: readonly PassedFile[]
  disabled: boolean
  verify: (part: readonly PassedFile[]) => Promise<void>
  scope: string
}) {
  const [busy, setBusy] = useState(false)
  const signature = JSON.stringify([checked,files.map(file => [file.key, file.size, file.stem, file.planId])])
  const [failure,setFailure]=useState<string>()
  const failed=failure===signature
  const [volume,setVolume]=useState({signature,part:0})
  const revision = useRef<AbortSignal|null>(null)
  const working = useRef(false)
  useLayoutEffect(() => {
    const current=new AbortController()
    revision.current=current.signal
    return () => current.abort()
  }, [signature,disabled])
  const volumes = passedVolumes(files)
  const index = volume.signature===signature && volume.part<volumes.length ? volume.part : 0
  async function download() {
    const slice = volumes[index]
    if (working.current || !slice || disabled) return
    const previous = revision.current
    const open = () => !!previous && !previous.aborted
    working.current = true
    setBusy(true)
    setFailure(undefined)
    try {
      await verify(slice)
      const zip = await passedZip(slice, open)
      await verify(slice)
      if (!open()) throw Error()
      const url = URL.createObjectURL(zip)
      const link = document.createElement('a')
      link.href = url
      link.download = (checked ? 't8-checked-' : 't8-passed-') + Date.now() + (volumes.length > 1 ? '-part-' + (index+1) : '') + '.zip'
      try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(url), 30_000) }
    } catch { setFailure(signature) }
    finally { working.current = false; setBusy(false) }
  }
  return <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
    <Button variant={checked?'outline':'default'} disabled={disabled || busy || !files.length} size="sm" onClick={() => void download()}>
      <DownloadIcon />{busy ? tr('正在核验…','Verifying…','กำลังตรวจสอบ…') : checked ? tr('下载勾选图','ZIP checked photos','ดาวน์โหลดรูปที่เลือก') : tr('下载通过图','ZIP passed photos','ดาวน์โหลดรูปที่ผ่าน')} ({files.length})
    </Button>
    {!!files.length&&<ShareAction checked={checked} key={signature+String(disabled||busy)} files={files} verify={verify} scope={scope} disabled={disabled||busy}/>}
    <span className="text-muted-foreground">{scope}</span>
    {skipped && (skipped.private+skipped.unavailable+skipped.invalid)>0 && <span className="text-muted-foreground">
      {tr('未包含','Excluded','ไม่รวม')} {[
        skipped.private>0 && tr('私密或受限','private/restricted','ส่วนตัวหรือจำกัด')+' '+skipped.private,
        skipped.unavailable>0 && tr('非本机或原图不可用','non-local or unavailable','ต้นฉบับไม่อยู่ในเครื่องหรือไม่พร้อม')+' '+skipped.unavailable,
        skipped.invalid>0 && tr('编号异常或重复','unverified or duplicate IDs','หมายเลขผิดหรือซ้ำ')+' '+skipped.invalid,
      ].filter(Boolean).join(' · ')}
    </span>}
    {volumes.length > 1 && <label className="flex flex-wrap items-center gap-1">
      {tr('超过 256 MiB，请逐包下载','Over 256 MiB. Download each part.','เกิน 256 MiB โปรดดาวน์โหลดทีละส่วน')}
      <select className="rounded border bg-background p-1" disabled={busy} value={index} onChange={e => setVolume({signature,part:Number(e.target.value)})}>
        {volumes.map((photos,i) => <option value={i} key={i}>{i+1}/{volumes.length} · {photos.length} · {Math.ceil(photos.reduce((s,f)=>s+f.size,0)/1048576)} MiB</option>)}
      </select>
    </label>}
    {failed && <span role="alert" className="text-destructive">{tr('原图、权限或选片已变化，未导出。请重新核对。','Photos, access or selection changed. Nothing exported. Recheck.','ภาพ สิทธิ์ หรือรายการเปลี่ยน ยังไม่ส่งออก โปรดตรวจสอบ')}</span>}
  </div>
}

function ShareAction({files,verify,scope,disabled,checked}:Parameters<typeof PassedDownload>[0]){
  const [open,setOpen]=useState(false)
  return <>
    <Button size="sm" variant="outline" disabled={disabled}
      aria-label={t('分享与回选')+' · '+scope} onClick={()=>setOpen(true)}>{t('分享与回选')}</Button>
    {open&&!disabled&&<ShareCopies kind={checked?'checked':'approved'} files={files} verify={verify} scope={scope} close={()=>setOpen(false)}/>}
  </>
}

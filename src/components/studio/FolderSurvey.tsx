import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ZoomViewport } from '@/components/common/ZoomViewport'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useStudio } from '@/store/studioStore'
import { surveyText as tr } from '@/lib/photoSurveyLabels'
import { t } from '@/i18n'
import type { SeedanceBatch } from '@/lib/seedanceBatch'
import type { OutputProof } from '@/lib/batchDisk'
import {
  chooseFolderCopy, decideFolder, folderPassed, folderSlots, folderSnapshot, hasPassed, joinFolderProofs, readFolderPhoto, saveFolderMarks,
  scanFolder, verifyFolderPasses, type FolderDecision, type FolderPhoto,
} from '@/lib/folderSurvey'
import { ProjectShelfDialogs } from '@/components/history/ProjectShelfDialogs'
import { FolderMatch } from './FolderMatch'
import { PassedDownload } from './PassedDownload'

const perPage = 12
const unavailable = () => tr('缺失或未核验','Missing or unverified','ขาดหรือยังไม่ยืนยัน')
const title = () => tr('从本批选片','Review saved batch','คัดภาพจากชุดนี้')

function caption(row: FolderPhoto) {
  if (!row.exposure) return '#' + row.position + ' · ' + unavailable()
  return t('第 {n} 轮', { n: row.exposure.round }) + ' · ' +
    tr('第 ','Copy ','สำเนา ') + row.exposure.copy + tr(' 份','','')
}

function FolderImage({ batch, proof, label, preview, onMissing }: {
  batch: SeedanceBatch; proof: OutputProof; label: string; preview: boolean; onMissing: (id:string) => void
}) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true, objectUrl = ''
    void readFolderPhoto(batch, proof, preview, () => live).then(file => {
      if (!live) return
      objectUrl = URL.createObjectURL(file)
      setSrc(objectUrl)
    }).catch(error => {
      if (!live) return
      if (preview && error?.message === 'Preview unavailable') setFailed(true)
      else onMissing(proof.id)
    })
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [batch, proof, preview, onMissing])
  if (failed) return <span>{tr('无缩略图，点开原图','Open original','เปิดต้นฉบับ')}</span>
  if (!src) return <span>{t('正在加载…')}</span>
  return preview ? <img className="size-full object-contain" alt={label} src={src} onError={() => setFailed(true)} /> :
    <ZoomViewport imageUrl={src} alt={label} className="h-[72dvh]" />
}

type Undo = { marks: FolderDecision; proofs: OutputProof[]; page: number; mode: Mode }
type Mode = 'all' | 'passed' | 'round'

export function FolderSurvey({ batch, close }: { batch: SeedanceBatch; close: () => void }) {
  const { history, privacyReady, privacyMarks } = useStudio()
  const [page, setPage] = useState(0)
  const [mode, setMode] = useState<Mode>('all')
  const [verified, setVerified] = useState<OutputProof[]>([])
  const [marks, setMarks] = useState<FolderDecision>({})
  const [undo, setUndo] = useState<Undo>()
  const [retry, setRetry] = useState(0)
  const [target,setTarget]=useState<{proof:OutputProof; mode:'folder'|'compare'; live:()=>boolean}>()
  const [active, setActive] = useState<string>()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  // One batch per dialog. Keep a stable capability, not a fresh 100-row
  // snapshot every time progress elsewhere in the queue changes.
  const [owner] = useState(batch)
  const slots = useMemo(() => {
    try { return privacyReady ? folderSlots(batch, history, privacyMarks) : [] }
    catch { return [] }
  }, [batch, history, privacyReady, privacyMarks])
  const photos = useMemo(() => {
    const proofs = new Map(verified.map(p => [p.id,p]))
    return joinFolderProofs(slots, verified).map(row => row.proof ? { ...row, proof: proofs.get(row.id) } : row)
  }, [slots, verified])
  const alive = useRef(new Set<OutputProof>())
  useLayoutEffect(() => {
    const next = new Set(photos.flatMap(row => row.proof ? [row.proof] : []))
    alive.current=next
    return () => next.clear()
  }, [photos])
  function refresh(){
    if(lock.current||loading)return
    setLoading(true);setNotice('');setActive(undefined);setUndo(undefined);setVerified([])
    setRetry(n=>n+1)
  }
  useEffect(() => {
    let live = true
    void folderSnapshot(owner).then(async before => {
      if (!live) return
      const list = await scanFolder(owner, before.slots)
      if (!live) return
      const after = await folderSnapshot(owner)
      if (!live) return
      const matched = joinFolderProofs(after.slots, list.flatMap(r => r.proof ? [r.proof] : []))
      setVerified(matched.flatMap(r => r.proof ? [r.proof] : []))
      setMarks(after.marks)
    }).catch(() => {
      if (live) setNotice(tr('原批次或目录不可用，请检查原位置和访问权限。','Original batch or folder unavailable. Check its location and permissions.','ตรวจสอบตำแหน่งและสิทธิ์ของโฟลเดอร์เดิม'))
    }).finally(() => { if (live) setLoading(false) })
    return () => { live = false }
  }, [owner, retry])

  const onMissing = useCallback((id: string) => {
    setVerified(list => list.filter(p => p.id !== id))
    setActive(previous => previous === id ? undefined : previous)
    setNotice(tr('文件已变化，请重新核对。','A file changed. Recheck.','ไฟล์เปลี่ยน โปรดตรวจสอบอีกครั้ง'))
  }, [])
  const valid = photos.filter(p => p.proof)
  const passed = valid.filter(p => hasPassed(marks, p.proof))
  const downloads = folderPassed(owner, photos, marks)
  const enlarged = photos.find(row => row.id === active && row.proof)
  const action=target&&photos.some(p=>p.proof===target.proof)?target:undefined
  const original=action&&history.find(item=>item.id===action.proof.id&&item.batchId===owner.id)
  const origin=action&&{batch:owner,proof:action.proof,live:action.live}
  const selectProof=(proof:OutputProof,mode:'folder'|'compare')=>setTarget({proof,mode,live:()=>alive.current.has(proof)})
  const copies = owner.director?.shoot?.copies ?? 1
  const grouped = !!owner.director?.shoot?.planId && [2,4,8].includes(copies) &&
    photos.every(row => row.exposure && row.exposure.copy <= copies)
  const rounds = [...new Set(photos.flatMap(p => p.exposure ? [p.exposure.round] : []))]
  const singleRound = grouped && mode === 'round'
  const list = mode === 'passed' ? passed : photos
  const pages = singleRound ? rounds.length : Math.ceil(list.length / perPage)
  const index = Math.max(0, Math.min(page, pages - 1))
  const visible = singleRound ? photos.filter(row => row.exposure?.round === rounds[index]) :
    list.slice(index * perPage, (index + 1) * perPage)
  const busy = loading || saving
  const scroller = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { scroller.current?.scrollTo({ top: 0 }) }, [index,mode])
  function next() { if (index + 1 < pages) setPage(index + 1) }
  async function save(changed: FolderDecision, proofs: OutputProof[], revert = false) {
    if (busy || lock.current || proofs.some(p => !alive.current.has(p))) return
    lock.current = true
    setSaving(true)
    setNotice('')
    try {
      const updated = await saveFolderMarks(owner, marks, changed)
      setMarks(updated)
      setUndo(revert ? undefined : { marks, proofs, page: index, mode })
      if (revert && undo) { setMode(undo.mode); setPage(undo.page) }
      else if (singleRound) next()
    } catch {
      setNotice(tr('标记未保存，请重新核对。','Review not saved. Recheck.','ยังไม่บันทึก โปรดตรวจสอบ'))
    } finally { lock.current = false; setSaving(false) }
  }
  function choose(proof: OutputProof) {
    if (!singleRound) return void save(decideFolder(marks,[{ proof, pass: !hasPassed(marks,proof) }]),[proof])
    void save(chooseFolderCopy(marks,visible,proof),visible.flatMap(p => p.proof ? [p.proof] : []))
  }

  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="grid h-[93dvh] w-[97vw] max-w-[97vw] grid-cols-1 grid-rows-[auto_minmax(12rem,1fr)_auto] gap-3 overflow-y-auto p-3 sm:max-w-6xl sm:p-5">
      <DialogHeader className="text-left">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <DialogTitle>{title()}</DialogTitle>
          <span role="status" className="text-xs text-muted-foreground tabular-nums">{loading ? t('正在核对成片…') :
            tr('已完成 ','Completed ','เสร็จ ') + photos.length + ' · ' + tr('已核验 ','Verified ','ตรวจแล้ว ') + valid.length +
            ' · ' + tr('可选 ','Selectable ','เลือกได้ ') + valid.length + ' · ' + unavailable() + ' ' + (photos.length-valid.length)}</span>
        </div>
        <DialogDescription className="text-xs">{tr(
          '只看本批可交付的本机原图。按任务合并历史，缺项不补拍。通过标记单独随本批保存在本机，不占历史保留名额。',
          'Local deliverable originals only. History is matched by task. No retries. Batch passes stay local, separate from history and keep slots.',
          'เฉพาะต้นฉบับในเครื่องที่ส่งออกได้ จับคู่ประวัติตามงาน ไม่สร้างใหม่ เครื่องหมายผ่านเก็บแยกในเครื่อง ไม่ใช้โควตาประวัติ')}</DialogDescription>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button disabled={saving} size="sm" variant={mode === 'all' ? 'default' : 'outline'} onClick={() => { setMode('all'); setPage(0) }}>{t('全部')}</Button>
          <Button disabled={saving} size="sm" variant={mode === 'passed' ? 'default' : 'outline'} onClick={() => { setMode('passed'); setPage(0) }}>{tr('只看通过','Passed only','เฉพาะที่ผ่าน')}</Button>
          {grouped && <Button disabled={saving} size="sm" variant={singleRound ? 'default' : 'outline'} onClick={() => { setMode('round'); setPage(0) }}>{tr('每轮选一张','One per round','เลือกหนึ่งรูปต่อรอบ')}</Button>}
          <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>{tr('重新核对','Recheck','ตรวจซ้ำ')}</Button>
          <Button size="sm" variant="ghost" disabled={busy || !undo || undo.proofs.some(p => !photos.some(row => row.proof === p))}
            onClick={() => undo && void save(undo.marks,undo.proofs,true)}>{tr('撤销标记','Undo mark','เลิกทำ')}</Button>
          <PassedDownload files={downloads} disabled={busy || !privacyReady} scope={tr('本批','This batch','ชุดนี้')}
            verify={part => verifyFolderPasses(owner, photos, part)} />
        </div>
        {singleRound && <p className="text-xs">{t('第 {n} 轮',{n:rounds[index]})} · {tr(
          '选定后仅此份通过，自动前进；跳过不改本轮。','Pick one to replace this round’s passes and advance. Skip leaves it unchanged.',
          'เลือกหนึ่งรูปเพื่อแทนผลรอบนี้และไปต่อ ข้ามเพื่อคงเดิม')}</p>}
        {notice && <p role="alert" className="text-xs text-destructive">{notice}</p>}
      </DialogHeader>
      <div ref={scroller} className="min-h-0 overflow-y-auto">
        {!loading && !visible.length && <div className="p-8 text-center text-sm">{tr('此范围暂无可选图。','No photos here.','ไม่มีรูปในช่วงนี้')}</div>}
        {!loading && <div className="grid grid-cols-2 gap-2 md:grid-cols-3 lg:grid-cols-4">
          {visible.map(row => {
            const proof = row.proof, yes = hasPassed(marks, proof), name = caption(row)
            return <article key={row.id} aria-label={name} className={'min-w-0 rounded-xl border p-2 ' + (yes ? 'border-primary bg-primary/5' : '')}>
              <button type="button" disabled={!proof} aria-label={tr('查看原图','Original','ต้นฉบับ') + ' · ' + name}
                className="flex aspect-[5/4] w-full items-center justify-center overflow-hidden rounded-lg bg-muted/60 text-xs hover:bg-muted"
                onClick={() => setActive(row.id)}>
                {proof ? <FolderImage batch={owner} proof={proof} label={name} preview onMissing={onMissing}/> : unavailable()}
              </button>
              <div className="mt-2 flex flex-wrap items-center gap-1 text-xs">
                <div className="mr-auto"><strong>{name}</strong>{row.inHistory &&
                  <span className="block text-muted-foreground">{row.retained ? t('已保留') : tr('历史可见','In history','มีในประวัติ')}</span>}</div>
                {proof && <Button size="xs" disabled={saving} aria-pressed={yes} variant={yes ? 'default' : 'outline'} onClick={() => choose(proof)}>
                  {singleRound ? tr('选这张','Pick','เลือกรูปนี้') : yes ? tr('已通过','Passed','ผ่านแล้ว') : tr('通过','Pass','ผ่าน')}</Button>}
              </div>
              {proof&&<div className="mt-1 flex flex-wrap gap-1">
                <Button size="xs" variant="ghost" disabled={busy} onClick={()=>selectProof(proof,'folder')}>{t('加入项目')}</Button>
                {row.inHistory&&<Button size="xs" variant="ghost" disabled={busy} onClick={()=>selectProof(proof,'compare')}>{t('比较标记')}</Button>}
              </div>}
            </article>
          })}
        </div>}
      </div>
      <div className="flex flex-wrap items-center justify-center gap-3 text-xs tabular-nums">
        <Button size="sm" variant="outline" disabled={busy || !index} onClick={() => setPage(index-1)}>{singleRound ? tr('上一轮','Previous round','รอบก่อน') : t('上一页')}</Button>
        {pages ? index+1 : 0} / {pages}
        <Button size="sm" variant="outline" disabled={busy || index+1 >= pages} onClick={next}>{singleRound ? tr('跳过本轮','Skip round','ข้ามรอบนี้') : t('下一页')}</Button>
        <Button size="sm" disabled={saving} onClick={close}>{t('完成')}</Button>
      </div>
      {origin&&action.mode==='folder'&&<ProjectShelfDialogs request={{mode:'folder',source:origin}} onClose={()=>setTarget(undefined)} />}
      {origin&&action.mode==='compare'&&original&&<FolderMatch item={original} source={origin} close={()=>setTarget(undefined)}
        finish={next=>{setMarks(next);setTarget(undefined);setUndo(undefined);setNotice(t('已更新此份标记。'))}} />}
      {enlarged?.proof && <Dialog open onOpenChange={open => { if (!open) setActive(undefined) }}>
        <DialogContent className="sm:max-w-[88vw]">
          <DialogTitle>{caption(enlarged)}</DialogTitle>
          <FolderImage key={enlarged.id} batch={owner} proof={enlarged.proof} label={caption(enlarged)} preview={false} onMissing={onMissing}/>
        </DialogContent>
      </Dialog>}
    </DialogContent>
  </Dialog>
}

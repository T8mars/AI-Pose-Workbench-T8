import { useEffect, useImperativeHandle, useMemo, useRef, useState, type PointerEvent, type Ref } from 'react'
import { t } from '@/i18n'
import { editableRasterHref } from '@/lib/localInpaintBrowser'
import { cropToView, FIT, surveyBox, surveyFrame, surveyPan, surveyZoom, type Rect, type SurveyView, type RepairPoint } from '@/lib/photoSurvey'
import { surveyText as label } from '@/lib/photoSurveyLabels'

type Gesture = { x: number; y: number; id: number; frame: Rect; view: SurveyView; box: boolean; moved: boolean }
type Props = {
  imageUrl: string; alt: string; box?: Rect; drawing: boolean; view: SurveyView
  zoomToMark?: Ref<(rect?: Rect) => void>
  points?: readonly RepairPoint[]; activePoint?: number
  activate: () => void; onView: (view: SurveyView) => void; onBox: (box: Rect) => void
}

export function PhotoSurveyViewport({ imageUrl, alt, box, points, activePoint, drawing, view, zoomToMark, activate, onView, onBox }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const drag = useRef<Gesture | null>(null)
  const [size, setSize] = useState({ width: 1, height: 1 })
  const [aspect, setAspect] = useState<number>()
  const [failed, setFailed] = useState(false)
  const [preview, setPreview] = useState<Rect>()
  const local = useMemo(() => editableRasterHref(imageUrl), [imageUrl])
  const ready = !!aspect && size.width > 1 && size.height > 1 && !failed && local
  const frame = surveyFrame(view, size, aspect ?? 1)
  const outline = drawing ? preview ?? box : box
  useImperativeHandle(zoomToMark, () => (rect = box) => {
    if (rect && ready) onView(cropToView(rect, size, aspect))
  }, [box, onView, size, aspect, ready])
  useEffect(() => {
    if (drag.current?.box !== drawing) {
      drag.current = null
      setPreview(undefined)
    }
  }, [drawing])
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width || 1, height: entry.contentRect.height || 1 })
      drag.current = null
      setPreview(undefined)
    })
    observer.observe(root.current!)
    return () => observer.disconnect()
  }, [])

  function resetDrag() {
    drag.current = null
    setPreview(undefined)
  }
  function point(e: PointerEvent<HTMLDivElement>) {
    const area = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - area.left, y: e.clientY - area.top }
  }
  return <div ref={root} aria-busy={!!local && !failed && !ready} tabIndex={0} role="region" aria-label={t('{alt}；加减键缩放，方向键移动，0 键复位', { alt })}
    className="relative min-h-0 flex-1 overflow-hidden bg-zinc-950 select-none focus-visible:outline-2 focus-visible:outline-ring"
    style={{ touchAction: drawing || view.zoom > 1 ? 'none' : 'pan-y',
      cursor: drawing ? 'crosshair' : view.zoom > 1 ? 'grab' : 'pointer' }}
    onKeyDown={event => {
      const step = 0.15 / view.zoom
      const direction: Record<string, number[]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      if (event.key === '+' || event.key === '=') onView(surveyZoom(view, view.zoom * 1.25))
      else if (event.key === '-') onView(surveyZoom(view, view.zoom / 1.25))
      else if (event.key === '0') onView(FIT)
      else if (Object.hasOwn(direction, event.key)) {
        const [dx, dy] = direction[event.key]
        onView(surveyPan(view, frame, size, dx * frame.width, dy * frame.height))
      } else if (event.key === 'Enter' || event.key === ' ') activate()
      else return
      event.preventDefault()
    }}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary) return
      if (drawing && !ready) return
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { ...point(event), id: event.pointerId, frame, view, box: drawing, moved: false }
    }}
    onPointerMove={event => {
      const start = drag.current
      if (!start || start.id !== event.pointerId) return
      const end = point(event)
      const dx = start.x - end.x, dy = start.y - end.y
      if (start.box) setPreview(surveyBox(start.frame, start, end, size))
      else if (start.moved || Math.hypot(dx, dy) >= 4) {
        start.moved = true
        if (view.zoom > 1 && ready) onView(surveyPan(start.view, start.frame, size, dx, dy))
      }
    }}
    onPointerUp={event => {
      const start = drag.current
      if (!start || start.id !== event.pointerId) return
      const end = point(event)
      if (start.box && drawing) {
        const rect = surveyBox(start.frame, start, end, size)
        if (rect) {
          activate()
          onView(cropToView(rect, size, aspect))
          onBox(rect)
        }
      } else if (!start.box && !start.moved && Math.hypot(start.x - end.x, start.y - end.y) < 4) activate()
      resetDrag()
    }}
    onLostPointerCapture={resetDrag} onPointerCancel={resetDrag}>
    {failed || !local ? <p className="absolute inset-0 grid place-content-center p-2 text-center text-xs text-white">
      {label('未找到本机成片', 'Local image unavailable', 'ไม่พบรูปในเครื่อง')}
    </p> : <div className="pointer-events-none absolute" style={ready ? { left: frame.x, top: frame.y, width: frame.width, height: frame.height } : { inset: 0 }}>
      <img alt={alt} src={imageUrl} draggable={false} className="size-full object-contain"
        onLoad={e => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
        onError={() => setFailed(true)} />
      {points?.map((point, i) => i !== activePoint && <div key={i} data-repair-point={i+1}
        className={'absolute border-2 border-dashed text-[10px] ' + (point.done ? 'border-emerald-400' : 'border-white')}
        style={{ left: point.box.x * frame.width, top: point.box.y * frame.height,
          width: point.box.width * frame.width, height: point.box.height * frame.height }}>
        <span className="bg-black/75 px-1 text-white">{i+1}{point.done ? ' ✓' : ''}</span>
      </div>)}
      {outline && <div data-survey-box="" className="absolute border-2 border-amber-300 ring-1 ring-black/50"
        style={{ left: outline.x * frame.width, top: outline.y * frame.height,
          width: outline.width * frame.width, height: outline.height * frame.height }}>
        {!preview && activePoint !== undefined && <span className="bg-amber-300 px-1 text-[10px] text-black">{activePoint+1}</span>}
      </div>}
    </div>}
  </div>
}

import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { MinusIcon, PlusIcon, RotateCcwIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { t } from '@/i18n'
import { boundedView, wheelScale, zoomPercent } from './viewerZoom'

export interface ZoomViewportProps {
  imageUrl?: string
  alt?: string
  children?: ReactNode
  contentWidth?: number
  contentHeight?: number
  resetKey?: string | number
  className?: string
}

/** Zoom is relative to fit, so 100% always shows the complete image. */
export function ZoomViewport(props: ZoomViewportProps & { onImageReady?: (url?: string, width?:number, height?:number) => void }) {
  const restoreFocus = useRef(false)
  return <ZoomSurface key={`${props.imageUrl}|${props.resetKey}|${props.contentWidth}|${props.contentHeight}`} {...props} restoreFocus={restoreFocus} />
}

function ZoomSurface({ imageUrl, alt: altProp, children, contentWidth = 1000, contentHeight = 1400, className, restoreFocus, onImageReady }:
  ZoomViewportProps & { restoreFocus: RefObject<boolean>; onImageReady?: (url?: string, width?:number, height?:number) => void }) {
  const alt = altProp ?? t('图片预览')
  const viewport = useRef<HTMLDivElement>(null)
  const shrink = useRef<HTMLButtonElement>(null)
  const expand = useRef<HTMLButtonElement>(null)
  // The keyed surface resets on a gallery switch. Keep keyboard users inside it,
  // but never steal focus from an external thumbnail, selector or dialog button.
  useLayoutEffect(() => {
    const el = viewport.current
    if (restoreFocus.current) el?.focus({ preventScroll: true })
    return () => { restoreFocus.current = !!el?.parentElement?.contains(document.activeElement) }
  }, [restoreFocus])
  const [size, setSize] = useState({ width: 1, height: 1 })
  const [natural, setNatural] = useState({ width: contentWidth, height: contentHeight })
  const [view, setView] = useState({ zoom: 1, x: 0, y: 0 })
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')
  const ready = children != null || status === 'ready'
  const current = useRef(view)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const previous = useRef<{ x: number; y: number; distance: number } | null>(null)
  const fit = Math.min(size.width / natural.width, size.height / natural.height)
  const update = (next: typeof view) => {
    // Disabling the focused +/- button otherwise leaves keyboard users on body.
    const disabled = next.zoom <= 1 ? shrink.current : next.zoom >= 8 ? expand.current : null
    if (disabled && document.activeElement === disabled) viewport.current?.focus({ preventScroll: true })
    current.current = next
    setView(next)
  }
  const reset = () => { pointers.current.clear(); previous.current = null; update({ zoom: 1, x: 0, y: 0 }) }
  const zoomAt = (zoom: number, x = 0, y = 0, dx = 0, dy = 0) => {
    const old = current.current
    const nextZoom = zoom < 1 + 1e-9 ? 1 : zoom > 8 - 1e-9 ? 8 : zoom
    const ratio = nextZoom / old.zoom
    update(boundedView({ zoom: nextZoom, x: x + dx - (x - old.x) * ratio, y: y + dy - (y - old.y) * ratio }, size, natural))
  }
  const resized = useEffectEvent(({ width, height }: DOMRectReadOnly) => {
    if (width <= 0 || height <= 0 || (width === size.width && height === size.height)) return
    const frame = { width, height }
    pointers.current.clear(); previous.current = null
    update(boundedView(current.current, frame, natural, fit))
    setSize(frame)
  })
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => resized(entry.contentRect))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const handleWheel = useEffectEvent((event: WheelEvent) => {
    if (!event.deltaY || !ready) return
    event.preventDefault()
    const rect = viewport.current!.getBoundingClientRect()
    zoomAt(current.current.zoom * wheelScale(event, rect.height), event.clientX - rect.left - rect.width / 2, event.clientY - rect.top - rect.height / 2)
  })
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    const wheel = (event: WheelEvent) => handleWheel(event)
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [])
  const gesture = () => {
    const points = [...pointers.current.values()]
    if (!points.length) return null
    if (points.length === 1) return { ...points[0], distance: 0 }
    return { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2, distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y) }
  }
  return <div className={cn('flex min-h-0 w-full flex-col gap-2', className)}
    onKeyDown={(e) => {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !ready) return
      const delta: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }
      const old = current.current
      if (delta[e.key] && old.zoom > 1) {
        e.preventDefault()
        e.stopPropagation()
        const [x, y] = delta[e.key]
        update(boundedView({ zoom: old.zoom, x: old.x + x, y: old.y + y }, size, natural))
      }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAt(old.zoom * 1.25) }
      if (e.key === '-') { e.preventDefault(); zoomAt(old.zoom / 1.25) }
      if (e.key === '0' || e.key === 'Home') { e.preventDefault(); reset() }
    }}>
    <div role="group" className="flex shrink-0 flex-wrap items-center justify-center gap-2" aria-label={t('图片缩放控制')}>
      <Button ref={shrink} type="button" variant="outline" className="min-h-11 min-w-11" aria-label={t('缩小图片')} disabled={!ready || view.zoom <= 1} onClick={() => zoomAt(current.current.zoom / 1.25)}><MinusIcon className="size-4" /></Button>
      <span className="min-w-16 text-center text-sm tabular-nums" aria-live="polite">{zoomPercent(view.zoom)}%</span>
      <Button ref={expand} type="button" variant="outline" className="min-h-11 min-w-11" aria-label={t('放大图片')} disabled={!ready || view.zoom >= 8} onClick={() => zoomAt(current.current.zoom * 1.25)}><PlusIcon className="size-4" /></Button>
      <Button type="button" variant="outline" className="min-h-11" disabled={!ready} onClick={reset}><RotateCcwIcon className="size-4" />{t('适应窗口')}</Button>
    </div>
    <div ref={viewport} data-zoom-surface="" tabIndex={0} role="region" aria-label={t('{alt}；加减键缩放，方向键移动，0 键复位', { alt })}
      className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-muted/60 outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
      style={{ touchAction: 'none', cursor: view.zoom > 1 ? 'grab' : 'default' }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !ready) return
        e.currentTarget.focus(); e.currentTarget.setPointerCapture(e.pointerId)
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY }); previous.current = gesture()
      }}
      onPointerMove={(e) => {
        if (!pointers.current.has(e.pointerId)) return
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
        const next = gesture(), old = previous.current
        if (next && old) {
          const rect = e.currentTarget.getBoundingClientRect()
          const ratio = next.distance > 0 && old.distance > 0 ? next.distance / old.distance : 1
          zoomAt(current.current.zoom * ratio, old.x - rect.left - rect.width / 2, old.y - rect.top - rect.height / 2, next.x - old.x, next.y - old.y)
        }
        previous.current = next
      }}
      onPointerUp={(e) => { pointers.current.delete(e.pointerId); previous.current = gesture() }}
      onPointerCancel={(e) => { pointers.current.delete(e.pointerId); previous.current = gesture() }}
      onLostPointerCapture={(e) => { pointers.current.delete(e.pointerId); previous.current = gesture() }}>
      <div className="pointer-events-none absolute top-1/2 left-1/2 origin-center select-none" style={{ width: natural.width, height: natural.height, transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${fit * view.zoom})` }}>
        {children ?? (imageUrl && status !== 'failed' && <img src={imageUrl} alt={alt} draggable={false} className="h-full w-full object-contain"
          onError={() => { reset(); setStatus('failed'); onImageReady?.() }}
          onLoad={(e) => {
            setNatural({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
            reset(); setStatus('ready'); onImageReady?.(imageUrl,e.currentTarget.naturalWidth,e.currentTarget.naturalHeight)
          }} />)}
      </div>
      {!children && status === 'failed' && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/90 p-4 text-center" onPointerDown={(e) => e.stopPropagation()}>
        <p role="status" className="text-sm text-muted-foreground">{t('图片加载失败，请检查网络后重试。')}</p>
        <Button type="button" variant="outline" className="min-h-11" onClick={() => { setStatus('loading'); viewport.current?.focus({ preventScroll: true }) }}>{t('重新加载图片')}</Button>
      </div>}
    </div>
    <p className="shrink-0 text-center text-xs text-muted-foreground">{t('滚轮或双指缩放 · 放大后拖动 · 100% 为适应窗口')}</p>
  </div>
}

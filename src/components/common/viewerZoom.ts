/** Wheel deltas can be pixels, lines or pages depending on the browser and device. */
export function wheelScale(event: WheelEvent, pageHeight: number) {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pageHeight : 1
  return Math.exp(-event.deltaY * unit * 0.002)
}

export function limitPan(value: number, extent: number) {
  return Math.max(-extent, Math.min(extent, value))
}

type Size = { width: number; height: number }
type View = { zoom: number; x: number; y: number }

/** Keep the same source pixel under the viewport center after a resize,
 * unless the new bounds require centering that axis. */
export function boundedView(view: View, frame: Size, image: Size, previousFit?: number): View {
  const fit = Math.min(frame.width / image.width, frame.height / image.height)
  const ratio = previousFit ? fit / previousFit : 1
  const maxX = Math.max(0, (image.width * fit * view.zoom - frame.width) / 2)
  const maxY = Math.max(0, (image.height * fit * view.zoom - frame.height) / 2)
  return { zoom: view.zoom, x: limitPan(view.x * ratio, maxX), y: limitPan(view.y * ratio, maxY) }
}

// Don't label a pannable image "100%" or an expandable image "800%".
export function zoomPercent(zoom: number) {
  return zoom <= 1 ? 100 : zoom >= 8 ? 800 : Math.max(101, Math.min(799, Math.round(zoom * 100)))
}

export function viewerDownloadName(url: string) {
  const type = /^data:image\/(png|jpe?g|webp|gif|avif)[;,]/i.exec(url)?.[1] ??
    (/^data:/i.test(url) ? undefined : /\.(png|jpe?g|webp|gif|avif)$/i.exec(url.split(/[?#]/, 1)[0])?.[1])
  const ext = type?.toLowerCase()
  return ext ? 'image.' + (ext === 'jpeg' ? 'jpg' : ext) : 'image'
}

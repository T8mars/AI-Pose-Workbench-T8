// Capture at the transition, not when the next target is clicked. Never
// lock the whole page: a new location or a keyboard action is independent.
let stop: (()=>void)|undefined
export function protectDismissal(event?: MouseEvent) {
  stop?.()
  if (!event || event.type==='click' && event.detail===0) return
  const x=event.clientX, y=event.clientY
  const radius='pointerType' in event && event.pointerType==='touch' ? 22 : 10
  const controller=new AbortController()
  const until=performance.now()+420
  const timer=setTimeout(clear,460)
  function clear() {
    controller.abort()
    clearTimeout(timer)
    if(stop===clear)stop=undefined
  }
  function guard(next:MouseEvent) {
    if (next.type==='click' && !next.detail) return
    if (performance.now()>=until || Math.hypot(next.clientX-x,next.clientY-y)>radius) return clear()
    next.preventDefault()
    next.stopImmediatePropagation()
  }
  stop=clear
  const options={capture:true, signal:controller.signal}
  window.addEventListener('pointerdown',guard,options)
  window.addEventListener('click',guard,options)
}

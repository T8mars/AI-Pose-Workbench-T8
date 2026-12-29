import { useCallback, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'

export type GalleryCursor = { first?:string; offset:number; active?:string; shown:number }
export function useGalleryCursor(
  memo: Map<string,GalleryCursor>, section:string, pageSize:number,
  ids: string[], pending:boolean,
) {
  const [start]=useState(()=>memo.get(section))
  const [range,setRange]=useState(()=>({shown:start?.shown??pageSize,anchor:start?.first}))
  // If new items were inserted ahead of the saved card, include its new
  // page in the initial render. Never grow the grid from a layout effect.
  const offset=range.anchor?ids.indexOf(range.anchor):-1
  const shown=offset<range.shown?range.shown:Math.ceil((offset+1)/pageSize)*pageSize
  const [active,setActive]=useState(start?.active)
  const scroll=useRef<HTMLDivElement>(null)
  const grid=useRef<HTMLDivElement>(null)
  const focusNext=useRef<string|undefined>(undefined)
  const restore=useRef(start)
  const index=active==null ? 0 : ids.indexOf(active)
  const current=index>=0 && index<shown ? index : 0

  const cards=useCallback(()=>{
    return Array.from(grid.current?.querySelectorAll<HTMLButtonElement>('[data-ref-key]')??[])
  },[])
  // The modal scales during its opening animation. Client rectangles would
  // introduce up to 5% drift on each reopen, amplified on long lists.
  function topOf(node:HTMLElement,root:HTMLElement) {
    let top=0
    for(let n:HTMLElement|null=node;n && n!==root;n=n.offsetParent as HTMLElement|null)top+=n.offsetTop
    return top
  }
  const remember=useCallback(()=>{
    const root=scroll.current
    if (!root || pending || restore.current) return
    const top=root.scrollTop
    const first=cards().find(b=>topOf(b,root)+b.offsetHeight>top+1)
    if(!first)return
    memo.set(section,{active:ids[current],shown,first:first.dataset.refKey,offset:topOf(first,root)-top})
  },[cards,current,ids,memo,pending,section,shown])
  function resetScroll() {
    memo.delete(section)
    restore.current=undefined
    focusNext.current=undefined
    setRange({shown:pageSize,anchor:undefined})
    setActive(undefined)
    if(scroll.current)scroll.current.scrollTop=0
  }
  useLayoutEffect(()=>{
    const root=scroll.current
    if(!root || pending)return
    const saved=restore.current
    if (saved) {
      const n=saved.first ? ids.indexOf(saved.first) : -1
      restore.current=undefined
      const target=n>=0 ? cards()[n] : undefined
      if(target)root.scrollTop=topOf(target,root)-saved.offset
    }
    const next=focusNext.current
    if(next){
      focusNext.current=undefined
      const button=cards().find(b=>b.dataset.refKey===next)
      button?.focus({preventScroll:true})
      button?.scrollIntoView({block:'nearest',inline:'nearest'})
    }
    // Commit the selected card even if focus moved to a tab or the footer.
    remember()
  },[cards,ids,pending,remember])
  function navigate(e:KeyboardEvent<HTMLDivElement>) {
    if(e.altKey||e.metaKey||e.ctrlKey||e.nativeEvent.isComposing||!grid.current)return
    const el=e.target as HTMLElement
    const key=el.dataset.refKey ?? el.closest<HTMLElement>('[data-card-key]')?.dataset.cardKey
    if(key==null)return
    const i=ids.indexOf(key)
    if(i<0)return
    const cols=Math.max(1,getComputedStyle(grid.current).gridTemplateColumns.split(/\s+/).length)
    const moves:Record<string,number>={ArrowLeft:i-1,ArrowRight:i+1,ArrowUp:i-cols,ArrowDown:i+cols,Home:0,End:Math.min(shown,ids.length)-1}
    if(!Object.hasOwn(moves,e.key))return
    e.preventDefault()
    const n=Math.min(ids.length-1,Math.max(0,moves[e.key]))
    if(n===i)return
    focusNext.current=ids[n]
    if(n>=shown)setRange({shown:shown+pageSize,anchor:undefined})
    setActive(ids[n])
  }
  return {scroll,grid,remember,resetScroll,current,shown,setActive,navigate,more:()=>{
    focusNext.current=ids[shown];setActive(ids[shown]);setRange({shown:shown+pageSize,anchor:undefined})
  }}
}

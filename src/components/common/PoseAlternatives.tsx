import { poseAlternatives } from '@/lib/gallerySearch'
import { t,useLang } from '@/i18n'
import { Button } from '@/components/ui/button'

export function PoseAlternatives({value,count,choose}:{
  value:string;count:Parameters<typeof poseAlternatives>[2];choose:(text:string)=>void
}){
  const items=poseAlternatives(value,useLang(),count)
  return items.length?<div className="my-3 flex flex-wrap items-center justify-center gap-2 text-xs">
    <span>{t('换个说法试试')}</span>
    {items.map(({term,hits})=><Button key={term} variant="outline" size="sm" onClick={()=>choose(term)}>{term} ({hits})</Button>)}
  </div>:null
}

import { isT8Portrait, isT8Pose } from '@/api/gallery'
import { costumeName, portraitStyle, portraitTitle, poseName, term, type Lang } from '@/i18n'
import type { CostumeItem, PortraitItem, PoseItem } from '@/types/gallery'

type Entry = PortraitItem | CostumeItem | PoseItem
const index = new WeakMap<Entry, { lang: Lang; text: string }>()

export function searchTerms(query: string, lang: Lang) {
  return [...new Set(query.normalize('NFKC').toLocaleLowerCase(lang).split(/\s+/).filter(Boolean))]
}

// The picker and all three full pages must index the same visible metadata.
// Never search media URLs, inline image bytes, local paths or private notes.
function fields(item: Entry): (string | undefined)[] {
  if ('姿势名称' in item) {
    return [item.姿势名称, poseName(item), item.姿势编号, item.体系, item.分类, item.角度,
      ...[item.体系, item.分类, item.角度].filter(Boolean).map(term), isT8Pose(item) ? 'T8原创' : '']
  }
  if ('服装名称' in item) {
    const terms = [item.一级分类, item.分类, ...(item.标签 ?? [])].filter((v): v is string => !!v)
    return [item.服装名称, costumeName(item), item.日文名称, item.关键词, item.来源, ...terms, ...terms.map(term),
      item.source === 'system' ? 'T8原创 T8设计款' : '']
  }
  return [item.标题, portraitTitle(item), item.分区, item.发长, item.发型名称, portraitStyle(item),
    ...[item.分区, item.发长].filter(Boolean).map(term), isT8Portrait(item) ? 'T8原创' : '']
}

// Small, explicit rewrites for pose terminology. Only offered after an empty
// result; never expand an active search or drop another keyword automatically.
const poseSynonyms=[
  ['手撑地','撑地','手支地'],['两手','双手'],['两臂','双臂'],['一手','单手'],['两腿','双腿'],
  ['一条腿','单腿'],['回头看','回望','回眸'],['抬起手','举手','抬手'],['跪着','跪姿'],['坐着','坐姿'],
  ['躺着','卧姿'],['站着','站姿'],['侧躺','侧卧'],['趴着','俯卧'],['交叉腿','交腿','翘腿'],
  ['两膝','双膝'],['撩头发','撩发','扶发'],['抱着膝盖','抱膝'],['低头看','低头'],
  ['hand on floor','hand support'],['standing up','standing'],['looking back','turn back'],
  ['ท่ายืน','ยืน'],['ท่านั่ง','นั่ง'],['หันกลับ','เหลียวหลัง'],
]
export function poseAlternatives(input:string,lang:Lang,count:(match:(entry:Entry)=>boolean)=>number){
  const query=input.trim().normalize('NFKC').toLocaleLowerCase(lang)
  if(!query||query.length>100)return []
  const suggestions=new Set<string>()
  for(const group of poseSynonyms){
    const phrase=group.find(q=>query.includes(q))
    if(phrase)for(const word of group)if(word!==phrase)suggestions.add(query.replace(phrase,word))
  }
  return [...suggestions].slice(0,6).map(term=>({term,hits:count(galleryMatcher(term,lang))}))
    .filter(s=>s.hits>0).sort((a,b)=>b.hits-a.hits).slice(0,3)
}

export function galleryMatcher(query: string, lang: Lang) {
  const words = searchTerms(query, lang)
  return (item: Entry) => {
    if (!words.length) return true
    let row = index.get(item)
    if (row?.lang !== lang) {
      const text = [item.id, item.检索, ...fields(item)].filter(Boolean).join(' ').normalize('NFKC').toLocaleLowerCase(lang)
      index.set(item, row = { lang, text })
    }
    return words.every(word => row.text.includes(word))
  }
}

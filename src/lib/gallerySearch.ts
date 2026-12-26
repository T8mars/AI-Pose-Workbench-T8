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

export const LATEST_GALLERY_ORDER = '__latest__'

export function newestCatalogEntries<T extends { item: { catalogAddedOn?: string } }>(entries: T[]): T[] {
  // Legacy entries have no import dates. Keep their existing order rather than inventing dates from IDs.
  return entries.toSorted((a, b) => (b.item.catalogAddedOn ?? '').localeCompare(a.item.catalogAddedOn ?? ''))
}

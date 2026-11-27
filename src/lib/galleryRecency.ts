export const LATEST_GALLERY_ORDER = '__latest__'

export function sortCatalogByDate<T>(items: T[], addedOn: (item: T) => string | undefined, sameDateOrder?: (a: T, b: T) => number): T[] {
  return items.toSorted((a, b) => (addedOn(b) ?? '').localeCompare(addedOn(a) ?? '') || (sameDateOrder?.(a, b) ?? 0))
}

export function newestCatalogEntries<T extends { item: { catalogAddedOn?: string } }>(entries: T[]): T[] {
  // Legacy entries have no import dates. Keep their existing order rather than inventing dates from IDs.
  return sortCatalogByDate(entries, (entry) => entry.item.catalogAddedOn)
}

/** Only reveal the shipping list in this draft/round, never an old receipt. */
export function focusReferenceSlot(scope: HTMLElement | null, slot: number) {
  const list = scope?.querySelector<HTMLDetailsElement>('details[data-sent-references]')
  if (!list) return false
  list.open = true
  // The missing slot itself has no row. Focus the summary in that case.
  const item = list.querySelector<HTMLElement>('[data-sent-slot="' + slot + '"]') ?? list.querySelector('summary')
  if (!item) return false
  item.focus({ preventScroll: true })
  item.scrollIntoView({ block: 'center', inline: 'nearest' })
  return true
}

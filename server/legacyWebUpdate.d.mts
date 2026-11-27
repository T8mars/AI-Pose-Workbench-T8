export type LegacyPreview = { version: string; folder: string; dir: string; attempt?: string }
export function chooseLegacyPreview(root: string): LegacyPreview | undefined
export function confirmLegacyPreview(root: string, preview?: LegacyPreview): void
export function legacyWebPath(name: string): boolean

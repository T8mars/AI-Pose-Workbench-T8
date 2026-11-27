import type { IncomingMessage, ServerResponse } from 'node:http'
export function legacyUpdateControl(options: { token?: string; currentVersion: string; root: string; directory: string; restart?: () => Promise<void> }): ((req: IncomingMessage, res: ServerResponse, next: () => void) => void) | undefined

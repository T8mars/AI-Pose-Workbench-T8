import type { IncomingMessage, ServerResponse } from 'node:http'
export function legacyUpdateControl(options: { token?: string; currentVersion: string; directory: string }): ((req: IncomingMessage, res: ServerResponse, next: () => void) => void) | undefined

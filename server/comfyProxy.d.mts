import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
export function isComfyProxyPath(url?: string): boolean
export function discoverComfyListeners(): Promise<number[]>
export function createComfyProxy(options?: { target?: string; fetcher?: typeof fetch; discover?: () => Promise<number[]>; candidates?: string[] }): {
  web(req: IncomingMessage, res: ServerResponse): Promise<void>
  ws(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void>
}

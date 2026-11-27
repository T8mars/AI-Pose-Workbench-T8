const PORT = /^[1-9]\d{0,4}$/

export function parseComfyPort(value: string | null | undefined): number | undefined {
  if (!value || !PORT.test(value) || Number(value) > 65535) return
  return Number(value)
}

export function configuredComfyPort(baseUrl: string): number | undefined {
  const match = /^\/comfy\/port\/([^/]+)\/?$/.exec(baseUrl.trim())
  return parseComfyPort(match?.[1])
}

export function confirmedComfyPort(baseUrl: string, headers: Headers): number | undefined {
  if (/^\/comfy(?:\/|$)/.test(baseUrl)) return parseComfyPort(headers.get('x-t8-comfy-port'))
  try {
    const parsed = new URL(baseUrl)
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parseComfyPort(parsed.port || (parsed.protocol === 'https:' ? '443' : '80'))
    }
  } catch { /* Not a direct HTTP URL. */ }
}

export function confirmedComfyAlternatives(headers: Headers): number[] {
  return (headers.get('x-t8-comfy-candidate-ports') ?? '').split(',').slice(0, 16)
    .map(parseComfyPort).filter((port): port is number => port !== undefined)
}

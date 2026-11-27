import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { createProxyServer } from 'http-proxy-3'

const MAX_STATS = 48 * 1024
const PORT = /^[1-9]\d{0,4}$/
const validPort = value => PORT.test(String(value)) && Number(value) <= 65535
const loopback = port => 'http://127.0.0.1:' + port

export function isComfyProxyPath(url = '') {
  return /^\/comfy(?:\/|\?|$)/.test(url)
}

// Only return listening sockets owned by identifiable ComfyUI processes.
// Never print process command lines or probe arbitrary network addresses.
const listenerScript = String.raw`$ErrorActionPreference = 'Stop'
$netstat = Join-Path $env:SystemRoot 'System32\netstat.exe'
$rows = @(foreach ($line in (& $netstat -ano)) {
  # An unspecified remote TCP address with port 0 identifies a listening row,
  # independently of Windows' localized state label.
  if ($line -match '^\s*TCP\s+(?:127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):(\d+)\s+(?:0\.0\.0\.0|\[::\]):0\s+\S+\s+(\d+)\s*$') {
    [pscustomobject]@{ LocalPort = [int]$Matches[1]; OwningProcess = [int]$Matches[2] }
  }
})
if ($rows.Count -eq 0) { '[]'; exit 0 }
$owners = @{}
foreach ($row in $rows) { $owners[[int]$row.OwningProcess] = $true }
$comfy = @{}
foreach ($process in (Get-CimInstance -ClassName Win32_Process)) {
  $id = [int]$process.ProcessId
  if (-not $owners.ContainsKey($id)) { continue }
  if ($process.Name -match '^ComfyUI(?:[\w.-]+)?\.exe$' -or
      $process.CommandLine -match '(?i)(?:^|[\\/ "\t])ComfyUI[\\/]main\.py(?:["\s]|$)' -or
      ($process.CommandLine -match '(?i)(?:^|[\\/ "\t])main\.py(?:["\s]|$)' -and
       ($process.ExecutablePath -match '(?i)[\\/]ComfyUI(?:[_-][^\\/]+)?[\\/]' -or
        $process.CommandLine -match '(?i)(?:^|\s)--windows-standalone-build(?:\s|$)'))) {
    $comfy[$id] = $true
  }
}
$ports = @($rows | Where-Object { $comfy.ContainsKey([int]$_.OwningProcess) } | ForEach-Object { [int]$_.LocalPort } | Sort-Object -Unique | Select-Object -First 16)
ConvertTo-Json -InputObject $ports -Compress`

export function discoverComfyListeners() {
  if (process.platform !== 'win32') return Promise.resolve([])
  const exe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return new Promise(resolve => {
    execFile(exe, ['-NoProfile', '-NonInteractive', '-Command', listenerScript],
      { windowsHide: true, timeout: 4500, maxBuffer: 8192 }, (error, output) => {
        if (error) return resolve([])
        try {
          const rows = JSON.parse(output.trim())
          resolve(Array.isArray(rows) ? [...new Set(rows.filter(validPort).map(Number))].slice(0, 16) : [])
        } catch { resolve([]) }
      })
  })
}

async function isComfyBackend(base, fetcher) {
  try {
    const response = await fetcher(base + '/system_stats', {
      signal: AbortSignal.timeout(1200), redirect: 'error', credentials: 'omit',
      headers: { Accept: 'application/json' },
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      return false
    }
    const reader = response.body.getReader()
    const chunks = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_STATS) { await reader.cancel(); return false }
      chunks.push(Buffer.from(value))
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return Boolean(data?.system && typeof data.system === 'object' && !Array.isArray(data.system) && Array.isArray(data.devices))
  } catch { return false }
}

function portOf(base) {
  try {
    const u = new URL(base)
    return Number(u.port || (u.protocol === 'https:' ? '443' : '80'))
  } catch { return undefined }
}

export function createComfyProxy({ target = process.env.COMFYUI_URL, fetcher = fetch,
  discover = discoverComfyListeners, candidates } = {}) {
  const explicit = target?.trim()
  let pinned
  let resolving
  let lastUnbound
  let refreshAt = 0
  const confirmedPorts = new Set()
  const portChecks = new Map()
  const routed = new WeakMap()
  const proxy = createProxyServer({ changeOrigin: true })
  proxy.on('proxyRes', (reply, req) => {
    delete reply.headers['x-t8-comfy-port']
    delete reply.headers['x-t8-comfy-candidate-ports']
    const port = routed.get(req)
    if (validPort(port)) reply.headers['x-t8-comfy-port'] = String(port)
  })

  async function resolveTarget(port, ownPort) {
    if (port) {
      if (port === ownPort) return {}
      const base = loopback(port)
      if (confirmedPorts.has(port)) return { base }
      if (!portChecks.has(port)) {
        if (portChecks.size >= 12) return {}
        portChecks.set(port, isComfyBackend(base, fetcher).then(ok => {
          if (ok && confirmedPorts.size < 64) confirmedPorts.add(port)
          return ok ? { base } : {}
        }).finally(() => portChecks.delete(port)))
      }
      return portChecks.get(port)
    }
    if (explicit || pinned) return { base: explicit || pinned }
    if (lastUnbound && Date.now() < refreshAt) return lastUnbound
    resolving ??= Promise.resolve().then(async () => {
      const bases = (candidates ?? (await discover()).filter(validPort).map(loopback))
        .filter(base => portOf(base) !== ownPort)
      const states = await Promise.all(bases.map(base => isComfyBackend(base, fetcher)))
      const verified = [...new Set(bases.filter((_, i) => states[i]))]
      if (verified.length === 1) return { base: pinned = verified[0] }
      lastUnbound = { ports: verified.map(portOf).filter(validPort) }
      refreshAt = Date.now() + 1500
      return lastUnbound
    }).finally(() => { resolving = undefined })
    return resolving
  }

  function prepare(req) {
    const address = req.url ?? ''
    if (!isComfyProxyPath(address)) return
    let host
    if (!/^(?:127\.0\.0\.1|localhost|\[::1\])(?::[0-9]{1,5})?$/i.test(req.headers.host ?? '')) return
    try { host = new URL('http://' + req.headers.host) } catch { return }
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(host.hostname) ||
        req.headers['sec-fetch-site'] === 'cross-site' ||
        (req.headers.origin && req.headers.origin !== host.origin &&
        req.headers.origin !== 'https://' + req.headers.host)) return
    const configured = /^\/comfy\/port\/([^/?]+)(?=\/|\?|$)/.exec(address)
    if (/^\/comfy\/port(?:\/|\?|$)/.test(address) && !validPort(configured?.[1])) return { invalid: true }
    req.url = address.slice(configured ? configured[0].length : '/comfy'.length)
    if (!req.url.startsWith('/')) req.url = '/' + req.url
    delete req.headers.origin
    delete req.headers['x-t8-desktop-session']
    return { port: configured ? Number(configured[1]) : undefined, ownPort: Number(host.port || '80') }
  }

  function unavailable(res, status = 502, ports = []) {
    if (res.writableEnded || res.destroyed) return
    if (!res.headersSent) res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
      ...(ports.length > 1 && { 'X-T8-Comfy-Candidate-Ports': ports.join(',') }),
    })
    res.end(JSON.stringify({ error: status === 409 ? 'select-comfy-listener' : 'comfy-proxy-unavailable' }))
  }
  return {
    async web(req, res) {
      const route = prepare(req)
      if (!route) return unavailable(res, 403)
      if (route.invalid) return unavailable(res, 400)
      try {
        const { base, ports } = await resolveTarget(route.port, route.ownPort)
        if (!base) return unavailable(res, ports?.length > 1 ? 409 : 502, ports)
        routed.set(req, portOf(base))
        if (!res.destroyed && !res.writableEnded) proxy.web(req, res, { target: base }, () => unavailable(res))
      } catch { unavailable(res) }
    },
    async ws(req, socket, head) {
      const route = prepare(req)
      if (!route || route.invalid) return socket.destroy()
      try {
        const { base } = await resolveTarget(route.port, route.ownPort)
        if (!base) return socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n')
        if (!socket.destroyed) proxy.ws(req, socket, head, { target: base }, () => socket.destroy())
      } catch { socket.destroy() }
    },
  }
}

const MAX_ZIP = 64 * 1024 * 1024
const MAX_ENTRIES = 14
export const WORK_PACK_MAX_BYTES = MAX_ZIP

function bad(): never { throw new Error('资料包格式不正确，未导入任何内容。') }
const validName = /^(?:manifest\.json|images\/output\.png|images\/ref-(?:0[1-9]|1[0-2])\.png)$/

/** Only the small, stored ZIP subset that we write. Validate layout before reading any image. */
export function readWorkPackZip(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22 || bytes.length > MAX_ZIP) return bad()
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (i: number) => view.getUint16(i, true)
  const long = (i: number) => view.getUint32(i, true)
  const end = bytes.length - 22
  if (long(end) !== 0x06054b50 || word(end + 4) || word(end + 6) || word(end + 20)) return bad()
  const count = word(end + 10)
  const centralStart = long(end + 16)
  if (count < 2 || count > MAX_ENTRIES || word(end + 8) !== count || centralStart + long(end + 12) !== end) return bad()
  const entries = new Map<string, Uint8Array>()
  let local = 0
  let central = centralStart
  for (let i = 0; i < count; i++) {
    if (local + 30 > centralStart || central + 46 > end) return bad()
    if (long(local) !== 0x04034b50 || long(central) !== 0x02014b50 || long(central + 42) !== local) return bad()
    const len = word(local + 26)
    if (len > 24 || word(central + 28) !== len || word(local + 28) || word(central + 30) || word(central + 32) || word(central + 34) ||
        word(local + 6) || word(central + 8) || word(local + 8) || word(central + 10)) return bad()
    const size = long(local + 22)
    if (!size || long(local + 18) !== size || long(central + 20) !== size || long(central + 24) !== size ||
        long(local + 14) !== long(central + 16)) return bad()
    const from = local + 30
    const data = from + len
    const next = data + size
    if (next > centralStart || central + 46 + len > end) return bad()
    const name = String.fromCharCode(...bytes.subarray(from, data))
    if (!validName.test(name) || entries.has(name) || name !== String.fromCharCode(...bytes.subarray(central + 46, central + 46 + len))) return bad()
    const max = name === 'manifest.json' ? 16 * 1024 : 12 * 1024 * 1024
    if (size > max) throw new Error('资料包中的文件超过大小限制。')
    entries.set(name, bytes.subarray(data, next))
    local = next
    central += 46 + len
  }
  if (local !== centralStart || central !== end || !entries.has('manifest.json') || !entries.has('images/output.png')) return bad()
  return entries
}

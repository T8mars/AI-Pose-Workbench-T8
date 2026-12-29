import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { portableAssetName, validateDelivery, volumeNotice } from '../electron/update.mjs'

/** Build-only: require a byte-for-byte match with the embedded, pinned bridge resource.
 * No paths or URLs from the external JSON become install destinations. */
export async function releaseDelivery(directory, version, notes) {
  const path = join(directory, portableAssetName(version))
  const size = (await stat(path)).size
  let descriptor
  try { descriptor = await readFile(join(directory,'volume-descriptor.json')) }
  catch (error) {
    if (error.code !== 'ENOENT' || size < 2 * 1024 * 1024) throw new Error('Missing verified volume descriptor for small update')
    return { notes }
  }
  if (size > 8 * 1024 * 1024 || descriptor.length > 64 * 1024 ||
      !(await readFile(path)).includes(descriptor)) throw new Error('Volume descriptor not embedded in bootstrap')
  const d = JSON.parse(descriptor.toString('utf8').replace(/^\uFEFF/,''))
  if (d.version !== version || d.bridgeProtocol !== 2) throw new Error('Incompatible update bridge protocol or version')
  const delivery = {kind:'split-v1', archiveBytes:d.archiveBytes, archiveSha:d.archiveSha, exeBytes:d.exeBytes, exeSha:d.exeSha,
    parts:d.parts.map(({bytes,sha256})=>({bytes,sha256}))}
  const plan = validateDelivery(delivery,version)
  if (plan.archive.name !== d.archive || plan.final.name !== d.exe ||
      plan.parts.some((part,index)=>part.name!==d.parts[index].name)) throw new Error('Inconsistent split asset names')
  return { delivery, notes:volumeNotice(size,plan)+'\n\n'+notes }
}

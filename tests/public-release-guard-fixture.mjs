import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

export const deniedFixture = Buffer.from('neutral synthetic non-public asset fixture')
export const pngFixture = Buffer.from('synthetic supporter-only PNG bytes')
const digest = value => createHash('sha256').update(value).digest('hex')

export async function writePublicGuardFixture(file) {
  const excludedPacks = [[501, 600], [1201, 1300], [1301, 1400], [1401, 1500], [1501, 1600], [1601, 1700]].map(idRange => ({
    idRange, mediaSHA256Deny: [
      digest(deniedFixture), ...Array.from({ length: 199 }, (_, i) => digest('fixture ' + idRange.join('-') + ' asset ' + i)),
    ],
  }))
  for (let start = 1701; start <= 3601; start += 100) {
    excludedPacks.push({
      idRange: [start, start + 99], sourceFormat: 'png-original', archiveSHA256: digest('archive ' + start),
      mediaSHA256Deny: Array.from({length: 100}, (_, i) => digest(start + i === 3700 ? pngFixture : 'original ' + (start + i))),
    })
  }
  await writeFile(file, JSON.stringify({ project: 'T8', excludedPacks }))
  return file
}

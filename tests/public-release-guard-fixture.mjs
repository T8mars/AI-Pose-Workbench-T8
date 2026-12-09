import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'

export const deniedFixture = Buffer.from('neutral synthetic non-public asset fixture')
const digest = value => createHash('sha256').update(value).digest('hex')

export async function writePublicGuardFixture(file) {
  const excludedPacks = [[501, 600], [1201, 1300], [1301, 1400]].map(idRange => ({
    idRange, mediaSHA256Deny: [
      digest(deniedFixture), ...Array.from({ length: 199 }, (_, i) => digest('fixture ' + idRange.join('-') + ' asset ' + i)),
    ],
  }))
  await writeFile(file, JSON.stringify({ project: 'T8', excludedPacks }))
  return file
}

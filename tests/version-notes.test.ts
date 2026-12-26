import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { matchesLog, supporterPacks, versionNotes } from '../src/lib/versionNotes'
import en from '../src/i18n/locales/en'
import th from '../src/i18n/locales/th'

test('the running build has notes; publication dates belong to public tags, not drafts', () => {
  const current = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
  assert.equal(versionNotes[0].version, current, 'Add a short note for the new version before packaging')
  assert.equal(new Set(versionNotes.map(v => v.version)).size, versionNotes.length)
  const past = versionNotes.filter(v => v.date !== null)
  assert.ok(past.length >= 17)
  assert.equal(past.at(-1)?.version, '2.0.0')
  assert.ok(past.every((v,i) => /^\d{4}-\d{2}-\d{2}$/.test(v.date!) && (!i || v.date! <= past[i-1].date!)))
  for (const entry of versionNotes) {
    assert.match(entry.version, /^\d+\.\d+\.\d+$/)
    if (entry.date === null) assert.equal(entry.version, current)
    assert.ok(entry.changes.length && entry.changes.length <= 5)
    for (const text of [entry.title, ...entry.changes]) {
      assert.ok(text.length <= 80 && en[text] && th[text], text)
    }
  }
})

test('search accepts version or feature; notices include only the name, count and delivery type', () => {
  assert.ok(matchesLog('Ｖ２.５.０', 'v2.5.0'))
  assert.ok(matchesLog('手脚 3d', '3D 摆姿', '锁定手脚'))
  assert.ok(!matchesLog('手脚 3d', '3D'))
  assert.deepEqual(supporterPacks.filter(p=>p.kind==='t8').map(p=>p.title), ['泳装','空姐装','女仆装','护士装'])
  assert.equal(supporterPacks.filter(p=>p.kind==='png').length, 21)
  assert.deepEqual(supporterPacks.filter(p=>p.kind==='notice').map(p=>p.title), ['兔女郎装'])
  assert.equal(new Set(supporterPacks.map(p=>p.title)).size, supporterPacks.length)
  assert.equal(supporterPacks.reduce((n,p)=>n+p.count,0), 2600)
  assert.equal(supporterPacks.at(-1)?.title, '全身渔网装')
  for (const pack of supporterPacks) {
    assert.deepEqual(Object.keys(pack).sort(), ['count','kind','title'])
    assert.equal(pack.count, 100)
    assert.ok(en[pack.title] && th[pack.title])
  }
})

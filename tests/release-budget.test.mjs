import assert from 'node:assert/strict'
import { test } from 'node:test'
import { artifactBudget, formatBudget } from '../scripts/release-budget.mjs'

test('old clients accept a package up to but not above the schema 1 limit', () => {
  const hard = 350 * 1024 ** 2
  const previousRelease = artifactBudget('portable', 362804982)
  assert.equal(previousRelease.remaining, 4196618)
  assert.equal(previousRelease.lowHeadroom, true)
  assert.match(formatBudget(previousRelease), /4\.00 MiB/)
  assert.equal(artifactBudget('portable', hard).remaining, 0)
  assert.throws(() => artifactBudget('portable', hard + 1), /Do not sign or publish/)
})

test('legacy web has its own compatibility cap; invalid sizes are never signable', () => {
  assert.equal(artifactBudget('legacyWeb', 900 * 1024 ** 2).remaining, 0)
  assert.throws(() => artifactBudget('legacyWeb', 900 * 1024 ** 2 + 1), /exceeds/)
  assert.throws(() => artifactBudget('legacyWeb', 0), /Invalid/)
  assert.throws(() => artifactBudget('portable', NaN), /Invalid/)
})

import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const root = fileURLToPath(new URL('../', import.meta.url))
const upstream = 'https://github.com/anhao/ai-pose-gallery-zh.git'
const revision = '8b6243fb8d5329f4ed12efa1b1f1137908d49c92'
const assets = ['data', 'img', 'thumbs', 'skills', 'og-cover.jpg']
const scratchRoot = realpathSync(tmpdir())
const scratch = mkdtempSync(join(scratchRoot, 't8-pose-assets-'))

function git(...args) {
  execFileSync('git', args, { cwd: scratch, stdio: 'inherit' })
}

try {
  git('init', '--quiet')
  git('fetch', '--depth=1', '--no-tags', upstream, revision)
  git('checkout', '--quiet', 'FETCH_HEAD', '--', ...assets)
  for (const path of assets) {
    cpSync(join(scratch, path), join(root, path), { recursive: true, force: false })
  }
  console.log('图库素材已同步，保留了已有本地文件。')
} finally {
  if (dirname(realpathSync(scratch)) === scratchRoot) {
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3 })
  }
}

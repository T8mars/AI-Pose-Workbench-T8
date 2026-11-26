import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { GALLERY_REPOSITORY, GALLERY_REVISION } from './gallery-source.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))

const assets = ['data', 'img', 'thumbs', 'skills', 'og-cover.jpg']
const scratchRoot = realpathSync(tmpdir())
const scratch = mkdtempSync(join(scratchRoot, 't8-pose-assets-'))

function git(...args) {
  execFileSync('git', args, { cwd: scratch, stdio: 'inherit' })
}

try {
  git('init', '--quiet')
  git('fetch', '--depth=1', '--no-tags', GALLERY_REPOSITORY, GALLERY_REVISION)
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

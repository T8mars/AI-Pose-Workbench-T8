import { build as bundle } from 'esbuild'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { build as packageApp } from 'electron-builder'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const scratch = join(root, '.desktop-build')
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const dist = resolve(root, process.env.T8_RELEASE_DIST || 'dist')
const buildInfo = JSON.parse(await readFile(join(dist, 't8-build.json'), 'utf8'))
if (buildInfo.version !== manifest.version) throw new Error('The desktop bundle must contain the current app version')
await mkdir(scratch, { recursive: true })
const stage = await mkdtemp(join(scratch, 'app-'))
const runtime = join(stage, 'electron')

try {
  await prepareStage()
  await createPortableApp()
} finally {
  await rm(stage, { recursive: true, force: true, maxRetries: 3 })
}

async function prepareStage() {
  await mkdir(runtime, { recursive: true })
  await bundle({
    absWorkingDir: root,
    entryPoints: ['electron/main.mjs'],
    outfile: join(runtime, 'main.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    external: ['electron'],
  })
  const desktopFiles = ['preload.cjs', 'setup.html', 'setup.css', 'setup.mjs', 'icon.ico']
  const name = 'ai-pose-workbench-t8'
  const version = manifest.version
  await Promise.all([
    ...desktopFiles.map((file) => cp(join(root, 'electron', file), join(runtime, file))),
    cp(join(root, 'LICENSE'), join(stage, 'LICENSE')),
    cp(join(root, 'DISCLAIMER.md'), join(stage, 'DISCLAIMER.md')),
    cp(join(root, 'UPSTREAM_README.md'), join(stage, 'UPSTREAM_README.md')),
    cp(dist, join(stage, 'dist'), { recursive: true }),
    writeFile(join(stage, 'package.json'), JSON.stringify({
      name, version, description: 'AI Pose Workbench · T8', author: 'T8mars', main: 'electron/main.cjs',
    })),
    // The runtime is already bundled. Keep parent workspace packages out of the archive.
    writeFile(join(stage, 'package-lock.json'), JSON.stringify({
      name, version, lockfileVersion: 3, packages: { '': { name, version } },
    })),
  ])
  // Optimize only the staged portable copy; the repository and Vite dist stay intact.
  const packPython = process.env.T8_DESKTOP_PACK_PYTHON
  if (packPython) {
    const { stdout } = await promisify(execFile)(packPython, [join(root, 'scripts', 'optimize-portable-catalog.py'), join(stage, 'dist')], { cwd: root, windowsHide: true })
    process.stdout.write(stdout)
  }

  const index = join(stage, 'dist', 'index.html')
  const html = await readFile(index, 'utf8')
  await writeFile(index, html
    .replace(/<script defer src="https:\/\/u\.authbox\.cn\/script\.js"[^>]*><\/script>/, '')
    .replace(/<title>.*?<\/title>/, '<title>AI Pose Workbench · T8</title>'))
}

async function createPortableApp() {
  await packageApp({
    projectDir: stage,
    publish: 'never',
    config: {
      appId: 'com.t8mars.ai-pose-workbench',
      productName: 'AI Pose Workbench T8',
      electronVersion: manifest.devDependencies.electron,
      // Keep app-supported desktop languages and both English/Chinese locale fallbacks.
      // This does not alter or remove any gallery assets.
      electronLanguages: ['en-US', 'en-GB', 'zh-CN', 'zh-TW', 'th'],
      directories: { output: join(root, 'release') },
      npmRebuild: false,
      files: ['package.json', 'electron/**/*', 'dist/**/*', 'LICENSE', 'DISCLAIMER.md', 'UPSTREAM_README.md'],
      win: {
        target: [{ target: 'portable', arch: ['x64'] }],
        signExecutable: false,
        icon: join(runtime, 'icon.ico'),
      },
      portable: { artifactName: 'AI-Pose-Workbench-T8-${version}-win-x64.exe' },
    },
  })
}

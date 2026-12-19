import { build as bundle } from 'esbuild'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { build as packageApp } from 'electron-builder'
import { cp, link, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const local = process.argv.includes('--dir')
// Opt-in for local test builds only: the normal release remains fully self-contained.
const linked = local && process.argv.includes('--link-media')
const output = join(root, local ? 'release-local' : 'release')
// Optional: keep the extra staging copy off a nearly full installation drive.
const scratch = process.env.T8_DESKTOP_USE_TEMP === '1' ? join(tmpdir(), 't8-photo-build') : join(root, '.desktop-build')
const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const dist = resolve(root, process.env.T8_RELEASE_DIST || 'dist')
const buildInfo = JSON.parse(await readFile(join(dist, 't8-build.json'), 'utf8'))
if (buildInfo.version !== manifest.version) throw new Error('The desktop bundle must contain the current app version')
await mkdir(scratch, { recursive: true })
const stage = await mkdtemp(join(scratch, 'app-'))
const runtime = join(stage, 'electron')
const stagingOut = linked ? await mkdtemp(join(scratch, 'output-')) : output

try {
  await prepareStage()
  await createPortableApp()
  if (linked) await installLinkedBuild()
} finally {
  for (const folder of linked ? [stage, stagingOut] : [stage]) {
    if (dirname(resolve(folder)) !== resolve(scratch)) throw Error('Unexpected temporary folder')
    await rm(folder, { recursive: true, force: true, maxRetries: 3 })
  }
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
    .replace(/<title>.*?<\/title>/, '<title>AI 写真创作工作台 · T8</title>'))
}

async function createPortableApp() {
  await packageApp({
    projectDir: stage,
    publish: 'never',
    config: {
      appId: 'com.t8mars.ai-pose-workbench',
      productName: 'AI Pose Workbench T8',
      electronVersion: manifest.devDependencies.electron,
      // Offline packaging can reuse the matching installed Electron runtime.
      ...(process.env.T8_ELECTRON_DIST ? { electronDist: resolve(process.env.T8_ELECTRON_DIST) } : {}),
      // Keep app-supported desktop languages and both English/Chinese locale fallbacks.
      // This does not alter or remove any gallery assets.
      electronLanguages: ['en-US', 'en-GB', 'zh-CN', 'zh-TW', 'th'],
      directories: { output: stagingOut },
      ...(linked ? { asarUnpack: ['dist/assets/system-*/**/*'] } : {}),
      ...(local ? { executableName: 'AI 写真创作工作台' } : {}),
      npmRebuild: false,
      files: ['package.json', 'electron/**/*', 'dist/**/*', 'LICENSE', 'DISCLAIMER.md', 'UPSTREAM_README.md'],
      win: {
        target: [{ target: local ? 'dir' : 'portable', arch: ['x64'] }],
        signExecutable: false,
        icon: join(runtime, 'icon.ico'),
      },
      portable: { artifactName: 'AI-Pose-Workbench-T8-${version}-win-x64.exe' },
    },
  })
}

// Build off-drive first; publish into a fresh versioned directory, never over a running app.
// Link only stock images that are byte-identical to the built dist, never user libraries.
async function installLinkedBuild() {
  const from = join(stagingOut, 'win-unpacked')
  const assets = join('resources', 'app.asar.unpacked', 'dist', 'assets')
  const stock = (await readdir(join(dist, 'assets'), { withFileTypes: true }))
    .filter(d => d.isDirectory() && /^system-(costumes|portraits|poses)$/.test(d.name))
    .map(d => join(assets, d.name))
  if (!stock.length) throw Error('No built-in assets for linked build')
  for (const dir of stock) {
    if (!(await stat(join(from, dir))).isDirectory()) throw Error('Built-in media must be unpacked before linking')
  }
  await mkdir(output, { recursive: true })
  const dest = join(output, 'pending-' + manifest.version)
  // cp with errorOnExist creates its own new root; pre-creating it throws EEXIST.
  await cp(from, dest, { recursive: true, force: false, errorOnExist: true,
    filter: file => !stock.includes(relative(from, file)) })
  let count = 0
  for (const dir of stock) {
    const built = join(dist, 'assets', relative(assets, dir))
    const packaged = join(from, dir)
    const paths = await readdir(packaged, { recursive: true, withFileTypes: true })
    for (const entry of paths) {
      if (entry.isDirectory()) continue
      const rel = relative(packaged, join(entry.parentPath, entry.name))
      if (!entry.isFile() || rel.startsWith('..' + sep)) throw Error('Invalid media path')
      const source = join(built, rel)
      if (!(await readFile(source)).equals(await readFile(join(packaged, rel)))) throw Error('Changed staged file: ' + rel)
      const target = join(dest, dir, rel)
      await mkdir(dirname(target), { recursive: true })
      await link(source, target)
      count++
    }
  }
  console.log('Linked '+count+' verified built-in media files at '+dest)
}

import { spawn } from 'node:child_process'
import { lstatSync } from 'node:fs'
import path from 'node:path'

/** The original launcher arbitrates title ownership and closes its old preview before binding 4173. */
export function desktopRestartFor(projectRoot: string): (() => Promise<void>) | undefined {
  if (process.platform !== 'win32') return
  // No user-controlled executable, flags, cwd, or commands. Only the adjacent installed launcher.
  const directory = path.dirname(projectRoot)
  const launcher = path.join(directory, 'AI姿势图库.exe')
  try {
    if (!lstatSync(launcher).isFile()) return
  } catch {
    return
  }
  return () => new Promise<void>((resolve, reject) => {
    const child = spawn(launcher, ['--no-browser'], {
      cwd: directory, detached: true, windowsHide: true, stdio: 'ignore', shell: false,
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

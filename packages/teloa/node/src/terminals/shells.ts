import { constants } from 'node:fs'
import { access, readFile, stat } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { basename, isAbsolute, join } from 'node:path'

export function defaultShell() {
  return process.platform === 'win32'
    ? process.env.ComSpec || join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe')
    : process.env.SHELL || userInfo().shell || '/bin/sh'
}
/** Report installed login shells. A saved choice is checked again on the target just before launch. */
export async function availableShells() {
  const system =
    process.platform === 'win32'
      ? [
          join(
            process.env.SystemRoot ?? 'C:\\Windows',
            'System32',
            'WindowsPowerShell',
            'v1.0',
            'powershell.exe',
          ),
        ]
      : (await readFile('/etc/shells', 'utf8').catch(() => '/bin/sh\n/bin/bash')).split('\n')
  const shells: string[] = [],
    names = new Set<string>()
  for (const value of [defaultShell(), ...system]) {
    const path = value.trim(),
      name = basename(path).toLowerCase()
    if (
      !isAbsolute(path) ||
      path.length > 1024 ||
      ['false', 'nologin'].includes(name) ||
      names.has(name)
    )
      continue
    try {
      await access(path, constants.X_OK)
      if (!(await stat(path)).isFile()) continue
    } catch {
      continue
    }
    shells.push(path)
    names.add(name)
    if (shells.length === 16) break
  }
  return shells
}

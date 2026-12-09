// Runs Orca's own CLI for what the host API does not expose: the read-only commands below and
// `repo add` (Add project). Always with a timeout and no shell. Works the same for local and SSH
// workspaces: the CLI talks to this machine's Orca, which reaches remote hosts itself.
import { execFile } from 'node:child_process'
import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

const TIMEOUT_MS = 15_000
const MAX_BUFFER = 8 * 1024 * 1024

/** What CLI discovery reads from the machine; tests pass their own. */
export interface CliLookup {
  execPath?: string
  platform?: NodeJS.Platform
  env?: Readonly<Record<string, string | undefined>>
  /** Electron's `process.resourcesPath`, when the worker runs in Electron. */
  resourcesPath?: string
  home?: string
  /** Whether an executable file exists at the path. */
  isFile?: (path: string) => boolean
  /** Resolves symlinks (`/usr/local/bin/orca` → the app's launcher). */
  realpath?: (path: string) => string
}

/** True for a path that ends in Orca's bundled launcher: `…/Resources/bin/orca` or `…\resources\bin\orca.exe`. */
export function isBundledCli(path: string): boolean {
  return /[\\/]resources[\\/]bin[\\/]orca(?:\.exe)?$/i.test(path)
}

function defaultIsFile(path: string): boolean {
  try {
    return existsSync(path) && statSync(path).isFile()
  } catch {
    return false
  }
}

function defaultRealpath(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

/**
 * Where Orca's CLI may be, best first:
 * 1. `ORCA_CLI_PATH` (set by the person), then `ORCA_CLI_COMMAND` (set by Orca in its sessions).
 * 2. Beside the executable the worker runs in, and beside every enclosing folder. On macOS the
 *    plugin worker runs in a helper app nested inside Orca.app
 *    (`Orca.app/Contents/Frameworks/Orca Helper (Plugin).app/Contents/MacOS/…`), so the CLI at
 *    `Orca.app/Contents/Resources/bin/orca` is found by walking up, not next to `execPath`.
 * 3. Electron's `resourcesPath/bin`.
 * 4. The usual install folders (`/Applications/Orca.app`, `%LOCALAPPDATA%\Programs\Orca`, `/opt/Orca`).
 * 5. `orca` on PATH, but only when it resolves to Orca's bundled launcher: other tools are named
 *    `orca` too.
 */
export function cliCandidates(lookup: CliLookup = {}): string[] {
  const platform = lookup.platform ?? process.platform
  const env = lookup.env ?? process.env
  const execPath = lookup.execPath ?? process.execPath
  const resourcesPath = lookup.resourcesPath ?? (process as { resourcesPath?: string }).resourcesPath
  const home = lookup.home ?? safeHome()
  const win = platform === 'win32'
  const path = win ? win32 : posix
  const exe = win ? 'orca.exe' : 'orca'
  const out: string[] = []
  const add = (p: string | undefined | null) => {
    if (p && path.isAbsolute(p) && !out.includes(p)) out.push(p)
  }

  add(env.ORCA_CLI_PATH)
  add(env.ORCA_CLI_COMMAND)

  if (execPath && path.isAbsolute(execPath)) {
    let dir = path.dirname(execPath)
    for (let i = 0; i < 8; i++) {
      // macOS bundles use `Resources`; Windows and Linux installs use `resources`.
      for (const res of platform === 'darwin' ? ['Resources', 'resources'] : ['resources', 'Resources']) add(path.join(dir, res, 'bin', exe))
      if (/\.app$/i.test(dir)) add(path.join(dir, 'Contents', 'Resources', 'bin', exe))
      const up = path.dirname(dir)
      if (up === dir) break
      dir = up
    }
  }

  if (resourcesPath) add(path.join(resourcesPath, 'bin', exe))

  if (platform === 'darwin') {
    add('/Applications/Orca.app/Contents/Resources/bin/orca')
    if (home) add(posix.join(home, 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'))
  } else if (win) {
    const local = env.LOCALAPPDATA
    if (local) add(win32.join(local, 'Programs', 'Orca', 'resources', 'bin', exe))
    if (env.ProgramFiles) add(win32.join(env.ProgramFiles, 'Orca', 'resources', 'bin', exe))
  } else {
    add('/opt/Orca/resources/bin/orca')
    add('/usr/lib/orca/resources/bin/orca')
    add('/usr/share/orca/resources/bin/orca')
  }

  for (const dir of (env.PATH ?? env.Path ?? '').split(win ? ';' : ':')) {
    if (dir) add(path.join(dir, exe))
  }
  return out
}

function safeHome(): string | undefined {
  try {
    return homedir()
  } catch {
    return undefined
  }
}

/**
 * Finds Orca's own CLI. Returns null when none exists. The worker runs inside Orca's executable
 * (or one of its helpers); see `cliCandidates` for where it looks.
 */
export function findOrcaCli(execPath = process.execPath, platform = process.platform, lookup: CliLookup = {}): string | null {
  const isFile = lookup.isFile ?? defaultIsFile
  const realpath = lookup.realpath ?? defaultRealpath
  const env = lookup.env ?? process.env
  const explicit = new Set([env.ORCA_CLI_PATH, env.ORCA_CLI_COMMAND].filter((p): p is string => Boolean(p)))
  for (const candidate of cliCandidates({ ...lookup, execPath, platform })) {
    if (!isFile(candidate)) continue
    // An explicit setting is trusted; anything else must be Orca's bundled launcher.
    if (explicit.has(candidate) || isBundledCli(candidate) || isBundledCli(realpath(candidate))) return candidate
  }
  return null
}

export type ReadOnlyCommand = 'inbox' | 'worker-list' | 'agent-list' | 'worktree-list' | 'agent-installed'

const ARGS: Record<ReadOnlyCommand, string[]> = {
  inbox: ['orchestration', 'inbox', '--json', '--full', '--limit', '200'],
  'worker-list': ['orchestration', 'worker-list', '--json', '--full', '--limit', '100'],
  'agent-list': ['agent', 'list', '--json'],
  'worktree-list': ['worktree', 'list', '--json'],
  'agent-installed': ['agent', 'installed', '--json']
}

export function runOrcaCli(cli: string, command: ReadOnlyCommand): Promise<unknown> {
  return execJson(cli, ARGS[command])
}

/**
 * The one command that changes Orca: `orca repo add`, registering a Git repository as a project.
 * The path goes as its own argument (no shell); callers validate it first.
 */
export function addRepoWithCli(cli: string, path: string): Promise<unknown> {
  // Its refusals carry a generic code (`runtime_error`) and a useful message, so the message wins.
  return execJson(cli, ['repo', 'add', '--path', path, '--kind', 'git', '--json'], true)
}

function execJson(cli: string, args: string[], messageFirst = false): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      cli,
      args,
      { timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true },
      (error, stdout) => {
        if (error && !stdout) return reject(error)
        try {
          const parsed = JSON.parse(stdout) as { ok?: boolean; error?: { code?: string; message?: string } }
          if (parsed.ok === false) {
            const { code, message } = parsed.error ?? {}
            return reject(new Error((messageFirst ? message ?? code : code ?? message) ?? 'cli_error'))
          }
          resolve(parsed)
        } catch {
          reject(error ?? new Error('The Orca CLI did not answer with JSON.'))
        }
      }
    )
  })
}

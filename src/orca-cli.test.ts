import { assert, test } from 'orca/testing'
import { cliCandidates, findOrcaCli, isBundledCli } from './orca-cli'

const MAC_CLI = '/Applications/Orca.app/Contents/Resources/bin/orca'
const HELPER = '/Applications/Orca.app/Contents/Frameworks/Orca Helper (Plugin).app/Contents/MacOS/Orca Helper (Plugin)'
const only = (...paths: string[]) => (p: string) => paths.includes(p)

test('macOS: the plugin worker runs in a nested helper app; the CLI is found in Orca.app', () => {
  assert.equal(findOrcaCli(HELPER, 'darwin', { env: {}, isFile: only(MAC_CLI) }), MAC_CLI)
  // An Orca.app outside /Applications, launched from anywhere.
  const custom = '/Users/me/Apps/Orca.app/Contents/Resources/bin/orca'
  const helper = '/Users/me/Apps/Orca.app/Contents/Frameworks/Orca Helper (Plugin).app/Contents/MacOS/Orca Helper (Plugin)'
  assert.equal(findOrcaCli(helper, 'darwin', { env: {}, isFile: only(custom) }), custom)
})

test('the main executable layouts still work (Windows and Linux installs)', () => {
  const winCli = 'C:\\Users\\me\\AppData\\Local\\Programs\\Orca\\resources\\bin\\orca.exe'
  assert.equal(findOrcaCli('C:\\Users\\me\\AppData\\Local\\Programs\\Orca\\Orca.exe', 'win32', { env: {}, isFile: only(winCli) }), winCli)
  assert.equal(findOrcaCli('/opt/Orca/orca', 'linux', { env: {}, isFile: only('/opt/Orca/resources/bin/orca') }), '/opt/Orca/resources/bin/orca')
})

test('ORCA_CLI_PATH wins and is trusted as given', () => {
  const custom = '/custom/bin/my-orca'
  assert.equal(findOrcaCli(HELPER, 'darwin', { env: { ORCA_CLI_PATH: custom }, isFile: only(custom, MAC_CLI) }), custom)
  assert.equal(cliCandidates({ execPath: HELPER, platform: 'darwin', env: { ORCA_CLI_PATH: custom } })[0], custom)
})

test('an `orca` on PATH counts only when it is Orca\'s bundled launcher', () => {
  const lookup = { env: { PATH: '/usr/local/bin:/usr/bin' }, home: '/nowhere' }
  // /usr/local/bin/orca is a symlink into Orca.app: accepted.
  assert.equal(
    findOrcaCli('/elsewhere/node', 'darwin', { ...lookup, isFile: only('/usr/local/bin/orca'), realpath: () => MAC_CLI }),
    '/usr/local/bin/orca'
  )
  // Another tool called `orca`: refused.
  assert.equal(findOrcaCli('/elsewhere/node', 'darwin', { ...lookup, isFile: only('/usr/bin/orca'), realpath: (p) => p }), null)
})

test('nothing found gives null', () => {
  assert.equal(findOrcaCli(HELPER, 'darwin', { env: {}, home: '/nowhere', isFile: () => false }), null)
  assert.equal(isBundledCli(MAC_CLI), true)
  assert.equal(isBundledCli('C:\\Orca\\resources\\bin\\orca.exe'), true)
  assert.equal(isBundledCli('/usr/bin/orca'), false)
})

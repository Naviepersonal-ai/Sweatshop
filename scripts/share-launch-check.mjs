// Opt-in check of the packaged app through LaunchServices. The diagnostic
// exits before creating a window, opening the live service or listing sources.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, release, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import manifest from '../package.json' with { type: 'json' }

if (process.platform !== 'darwin') {
  console.log('Skipped the macOS window access launch check on this platform.')
  process.exit(0)
}
const bundle = resolve(process.argv[2] || join(homedir(), 'Applications', 'Sweatshop.app'))
assert.ok(bundle.endsWith('/Sweatshop.app'), 'Pass the path to the packaged Sweatshop.app bundle.')
const home = mkdtempSync(join(tmpdir(), 'sweatshop-launch-check-'))
try {
  const output = join(home, 'stdout')
  writeFileSync(output, '', { mode: 0o600 })
  const profile = {
    HOME: home,
    USERPROFILE: home,
    AGENT_HQ_HOME: join(home, 'test-data'),
    SWEATSHOP_MUTE_VOICES: '1',
    GEMINI_CLI_HOME: home,
    CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'),
  }
  const env = { ...process.env, ...profile }
  delete env.ELECTRON_RUN_AS_NODE
  const args = [
    '-n',
    '-W',
    ...Object.entries(profile).flatMap(([name, value]) => ['--env', name + '=' + value]),
    '--stdout',
    output,
    bundle,
    '--args',
    '--check-window-access',
  ]
  // The timeout terminates only our open(1) waiter. Never quit a user's app.
  const result = spawnSync('/usr/bin/open', args, { env, stdio: 'ignore', timeout: 15000 })
  if (result.error?.code === 'ETIMEDOUT')
    throw Error('Timed out waiting for the Sweatshop launch check. No app was force-quit.')
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'LaunchServices could not start the Sweatshop check.')
  const line = readFileSync(output, 'utf8').match(/^SWEATSHOP_WINDOW_CHECK (\{.*\})$/m)
  assert.ok(line, 'The app did not report window access. Check the installed version.')
  const { version, screen, native, route } = JSON.parse(line[1])
  assert.equal(version, manifest.version)
  assert.ok(['granted', 'denied', 'restricted', 'not-determined', 'unknown'].includes(screen))
  assert.equal(typeof native, 'boolean')
  assert.ok(['system', 'list'].includes(route))
  if (Number(release().split('.')[0]) >= 24) {
    assert.equal(native, true, 'macOS 15 or later requires a working single-window system picker.')
    if (screen !== 'granted' && screen !== 'restricted') assert.equal(route, 'system')
  }
  console.log('Sweatshop LaunchServices check passed', { version, screen, native, route })
} finally {
  rmSync(home, { recursive: true, force: true, maxRetries: 3 })
}

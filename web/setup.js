import { icon, mark, brand, esc, time } from './format.js'
import { api } from './api.js'

const guide = {
  codex:
    'Local Codex hooks report session, subagent, tool and approval events. Review hook trust in Codex, then start a new local thread. The optional observer can also track recent activity without hooks.',
  claude:
    'Claude Code hooks report local sessions, subagents, permissions and tool events. Review the commands in /hooks and start a new session. Claude chat in a web browser does not run CLI hooks.',
  gemini:
    'Gemini CLI hooks report sessions, turns and tool activity. Local telemetry can identify additional subagents when their own recordings are unavailable.',
}
export function wizard({ modal, refresh, close, confirm, toast }) {
  let provider = 'codex',
    request = 0
  const root = document.querySelector('#dialogBody')
  async function open(which = provider, note = '') {
    const id = ++request
    const anchor = root.firstChild
    const { providers, health } = await api('setup')
    if (id !== request || anchor !== root.firstChild) return
    provider = which
    const current = providers.find((x) => x.provider === which)
    const { installed, registered, telemetry, path, detected, error, changed } = current
    const { observer, observe, lastSeen } = health
    const button = (action, title, style = 'secondary') =>
      '<button class="' + style + '" data-config="' + action + '">' + title + '</button>'
    const pill = (label, ok) =>
      '<span class="state" style="--dot:' +
      (ok ? '#57d7a9' : '#d5a35d') +
      '"><i></i>' +
      esc(label) +
      '</span>'
    let html =
      '<div class="switch">' +
      providers
        .map(
          ({ provider: p }) =>
            '<button class="' +
            (provider === p ? 'active' : '') +
            '" data-provider="' +
            p +
            '">' +
            mark(p) +
            brand[p] +
            '</button>'
        )
        .join('') +
      '</div>'
    html +=
      '<div class="row">' +
      pill(detected ? 'CLI found' : 'CLI not found on PATH', detected) +
      pill(installed ? 'Hooks configured' : 'Hooks not connected', installed) +
      '</div>'
    if (note) html += '<p class="notice" role="status">' + esc(note) + '</p>'
    html +=
      '<p>Live automatically checks recent local ' +
      (which === 'claude' ? 'Claude Code' : which === 'gemini' ? 'Gemini CLI' : 'Codex') +
      ' session files while the office is visible. The connections below are optional.</p><p>' +
      guide[which] +
      '</p>'
    if (which === 'codex') {
      html +=
        '<div class="callout"><h3>Existing App Server</h3><p>Observe loaded threads and recent local records. Open the monitor for available public updates. Office chat stays local.</p>' +
        (health.scopedObserver
          ? '<small>Limited to the configured project folder. Hooks retain their own scope.</small>'
          : '') +
        '<div id="observerState">' +
        pill(observe ? observer.message : 'Observer off', observer.connected) +
        '</div>' +
        '<div class="actions">' +
        button(
          'observe',
          observe ? 'Disconnect observer' : 'Connect observer',
          observe ? 'secondary' : 'primary'
        ) +
        '</div></div>'
    }
    html +=
      '<div class="callout"><h3>Lifecycle hooks</h3><code>' +
      esc(path) +
      '</code><p>Sweatshop keeps event metadata on this computer. Filtered commands, code edits and tool images are held in memory. Images may show sensitive information. Chat never sends instructions to the provider.</p>' +
      (error ? '<p class="problem">' + esc(error) + '</p>' : '') +
      (changed ? '<p class="notice">Runtime moved. Review an update to the hook command.</p>' : '') +
      '<small>' +
      (lastSeen[which]
        ? 'Last reported hook at ' + time(lastSeen[which])
        : 'No hook received since Sweatshop started.') +
      '</small><div class="actions">' +
      (registered ? button('remove', 'Remove') : '') +
      button('probe', 'Test relay') +
      (!error ? button('install', installed ? 'Review update' : 'Review hooks', 'primary') : '') +
      '</div></div>'
    if (installed && which === 'gemini') {
      html +=
        '<div class="callout"><h3>Gemini subagents</h3><p>Gemini can send telemetry, including account and session metadata, to a private loopback endpoint. Prompt logging is off. Sweatshop keeps agent lifecycle metadata only. Existing telemetry is left alone.</p>' +
        pill(
          telemetry
            ? health.collector
              ? 'Collector listening'
              : 'Collector unavailable'
            : 'Optional collector off',
          health.collector
        ) +
        (health.lastTelemetry
          ? '<small>Last worker report at ' + time(health.lastTelemetry) + '</small>'
          : '') +
        '<div class="actions">' +
        button(
          telemetry ? 'unmonitor' : 'telemetry',
          telemetry ? 'Review removal' : 'Review telemetry'
        ) +
        '</div></div>'
    }
    html +=
      '<div class="row"><small>Keep local history for</small><input style="width:75px" id="days" type="number" min="1" max="365" value="' +
      health.days +
      '" aria-label="Days of history"><small>days</small><div class="spacer"></div>' +
      button('retention', 'Apply') +
      '</div>'
    modal('Connections', html, 'Plug')
    root
      .querySelectorAll('[data-provider]')
      .forEach((el) => (el.onclick = () => open(el.dataset.provider).catch(showError)))
    root.querySelectorAll('[data-config]').forEach(
      (el) =>
        (el.onclick = async () => {
          const valid = () => id === request && el.isConnected
          if (!valid()) return
          const actions = root.querySelectorAll('[data-config]')
          actions.forEach((btn) => (btn.disabled = true))
          try {
            const action = el.dataset.config
            if (action === 'probe') {
              const r = await api('probe', { provider: which })
              if (!valid()) return
              await open(
                which,
                r.ok
                  ? 'Relay reached Sweatshop. Start a real session to verify provider delivery.'
                  : 'Relay test failed. Check the local runtime.'
              )
            } else if (action === 'observe') {
              confirm(
                observe ? 'Disconnect Codex observer?' : 'Connect to local Codex?',
                observe
                  ? 'Hooks and retained history will stay in place.'
                  : 'Sweatshop will read recent thread metadata ' +
                      (health.scopedObserver
                        ? 'for the configured project folder'
                        : 'across your local projects') +
                      ' and keep it in the office history. It will not open a new Codex server or resume sessions.',
                observe ? 'Disconnect' : 'Connect',
                async (isCurrent) => {
                  await api('observe', { enabled: !observe, confirmed: true })
                  await refresh()
                  if (!isCurrent()) return
                  await open(
                    which,
                    observe ? 'Disconnected.' : 'Observer enabled. The crew updates as reports arrive.'
                  )
                },
                () => open()
              )
            } else if (action === 'retention') {
              const days = Number(root.querySelector('#days').value)
              if (!Number.isInteger(days) || days < 1 || days > 365)
                throw new Error('Choose 1 to 365 days.')
              confirm(
                'Keep ' + days + ' days of history?',
                'Older events and inactive workers outside this period will be permanently removed.',
                'Apply retention',
                async (isCurrent) => {
                  await api('retention', { days, confirmed: true })
                  await refresh()
                  if (isCurrent()) await open(which, 'Retention updated.')
                },
                () => open()
              )
            } else await preview(action, which, valid)
          } catch (e) {
            if (valid()) showError(e)
          } finally {
            actions.forEach((btn) => (btn.disabled = false))
          }
        })
    )
  }
  async function preview(action, which, valid) {
    const plan = await api('preview', { provider: which, action })
    if (!valid()) return
    const removal = action === 'remove' || action === 'unmonitor'
    const info =
      '<div class="callout"><strong>' +
      esc(plan.path) +
      '</strong><p>' +
      (plan.backup ? 'Backup before changes' : 'New file') +
      '</p>' +
      (plan.backup ? '<code>' + esc(plan.backup) + '</code>' : '') +
      '</div>' +
      '<p>' +
      (plan.removeFile ? 'The empty settings file created by Sweatshop will be removed. ' : '') +
      'Only the changes below will be applied. The relay uses this installation of Sweatshop. If you move the app, update its hooks.</p>' +
      '<pre>' +
      esc(JSON.stringify(plan.changes, null, 2)) +
      '</pre>' +
      '<details><summary>Relay files and checksum</summary><code>' +
      esc(plan.relay) +
      '<br>SHA-256 ' +
      esc(plan.relayDigest) +
      '</code></details>' +
      '<small>Review any trust prompt in the provider before starting a fresh session.</small><div class="actions"><button class="secondary" id="edit">Back</button><button class="primary" id="apply">' +
      (removal ? 'Confirm removal' : 'Approve changes') +
      '</button></div>'
    modal('Review ' + brand[which] + ' settings', info, 'ShieldCheck')
    root.querySelector('#edit').onclick = () => open().catch(showError)
    root.querySelector('#apply').onclick = async (e) => {
      const button = e.currentTarget
      button.disabled = true
      root.querySelector('#edit').disabled = true
      try {
        await api('apply', { id: plan.id, confirmed: true })
        if (!button.isConnected) return
        await open(
          which,
          removal
            ? 'Removed. Restart the CLI to reload settings.'
            : 'Changes saved. Restart the CLI and review hook trust.'
        )
      } catch (error) {
        if (button.isConnected) {
          root.querySelector('#edit').disabled = false
          showError(error)
        }
      }
    }
  }
  function showError(e) {
    const node = root.querySelector('.modal-content')
    if (!node) {
      toast(e.message)
      return
    }
    let p = node.querySelector('.problem')
    if (!p) {
      p = document.createElement('p')
      p.className = 'problem'
      node.append(p)
    }
    p.textContent = e.message
    p.scrollIntoView({ block: 'nearest' })
  }
  return open
}

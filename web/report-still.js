import { fitName, time } from './format.js'

const mono = '500 16px "HQ Mono", monospace'
const phases = new Map([
  ['started', ['Started', '#a6c3ff']],
  ['returned', ['Returned', '#7ce6bd']],
  ['error', ['Failed', '#ff978e']],
  ['approval', ['Approval requested', '#ffca88']],
])

function summary(result = {}) {
  const parts = []
  for (const key of ['tests', 'passed', 'failed', 'skipped', 'exitCode', 'durationMs']) {
    const n = result?.[key]
    if (!Number.isSafeInteger(n) || n < 0) continue
    if (key === 'exitCode') parts.push('Exit ' + n)
    else if (key === 'durationMs') parts.push(n + ' ms')
    else parts.push(n + ' ' + (key === 'tests' && n === 1 ? 'test' : key))
  }
  return parts.join(' · ')
}

// A report is a still of one filtered tool call. Never read inputs, outputs,
// provider instructions, or any other part of the worker's history here.
export function createReportStill(agent, row) {
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d', { alpha: false })
  const [phase, color] = phases.get(row.phase) || ['Reported', '#b2bbd1']
  const stamp = time(row.endedAt ?? row.at)
  const text = typeof row.text === 'string' && row.text.trim() !== '…' ? row.text.trim() : ''
  const preview = text || 'Preview hidden'
  const stats = summary(row.result)
  const details = ['Report snapshot', agent.name, agent.project, row.tool, phase, stamp, preview, stats]
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', details.filter(Boolean).join(' · '))

  // Break long paths on grapheme boundaries, including combined Thai vowels.
  ctx.font = mono
  const lines = ['']
  const segments = new Intl.Segmenter().segment(preview)
  for (const { segment } of segments) {
    const line = lines.at(-1) + segment
    if (segment !== '\n' && ctx.measureText(line).width <= 504) lines[lines.length - 1] = line
    else if (lines.length < 8) lines.push(segment === '\n' ? '' : segment)
    else {
      lines[7] += '…'
      break
    }
  }
  const height = 204 + 24 * lines.length + (stats ? 36 : 0)
  canvas.width = 1200
  canvas.height = height * 2
  ctx.scale(2, 2)
  const paint = (value, x, y, font, ink, width) => {
    ctx.font = font
    ctx.fillStyle = ink
    ctx.fillText(width ? fitName(ctx, value, width) : value, x, y)
  }
  const heading = '700 15px "DM Sans", sans-serif'
  const small = '500 14px "HQ Mono", monospace'
  const gradient = ctx.createLinearGradient(0, 0, 600, height)
  gradient.addColorStop(0, '#213048')
  gradient.addColorStop(1, '#101722')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 600, height)
  ctx.fillStyle = '#7ce6bd'
  for (const [i, h] of [7, 15, 11].entries()) ctx.fillRect(24 + i * 6, 35 - h, 4, h)
  paint('Report snapshot', 49, 34, heading, '#7ce6bd')
  ctx.textAlign = 'right'
  paint(stamp, 576, 34, small, '#c5d6ff')
  ctx.textAlign = 'left'
  paint(agent.name, 24, 68, '700 23px "DM Sans", sans-serif', '#eef3ff', 552)
  paint(agent.project || '', 24, 91, small, '#b2bbd1', 552)

  ctx.beginPath()
  ctx.roundRect(24, 110, 552, height - 134, 10)
  ctx.fillStyle = '#0b1019'
  ctx.fill()
  ctx.strokeStyle = '#35425a'
  ctx.stroke()
  paint(row.tool || 'Tool', 42, 137, heading, '#c5d6ff', 325)
  ctx.textAlign = 'right'
  paint(phase, 558, 137, heading, color)
  ctx.textAlign = 'left'
  ctx.fillStyle = '#303b4e'
  ctx.fillRect(25, 150, 550, 1)
  lines.forEach((line, i) => paint(line, 42, 180 + 24 * i, mono, text ? '#eef3ff' : '#b2bbd1'))
  if (stats) paint(stats, 42, height - 48, small, '#b2bbd1', 516)
  return canvas
}

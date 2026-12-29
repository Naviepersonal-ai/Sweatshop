// Both renderers supply head positions in CSS pixels. The overlay stays sharp
// at any zoom and never intercepts a click meant for a desk.
const clamp = (v, low, high) => Math.max(low, Math.min(high, v))
const pad = 8
const gap = 12

export function visibleSpeech(reports, roster, now) {
  const latest = new Map()
  for (const item of reports) {
    if (!(item.start <= now && now < item.until) || !roster.has(item.key)) continue
    const old = latest.get(item.key)
    if (!old || old.start <= item.start) latest.set(item.key, item)
  }
  return [...latest.values()].sort((a, b) => b.start - a.start).slice(0, 3)
}

export function covered(boxes, x, y, w, h, margin = 0) {
  return boxes.some(
    (b) =>
      x < b.x + b.w + margin && x + w > b.x - margin && y < b.y + b.h + margin && y + h > b.y - margin
  )
}

// Place the middle speaker first so neighbors can fan out on both sides.
// Prefer short tails directly above each head. A raised tier accommodates
// projected neighbors in a narrow camera view.
export function placeSpeech(heads, width, height) {
  const order = [...heads].sort((a, b) => a.x - b.x)
  if (order.length === 3) order.unshift(...order.splice(1, 1))
  const boxes = []
  for (const head of order) {
    const { w, h } = head
    const cx = head.x - w / 2
    const lefts = [cx]
    const tops = [head.y - gap - h, head.y + gap]
    for (const b of boxes) {
      lefts.push(b.x - w - pad, b.x + b.w + pad)
      tops.push(b.y - h - pad, b.y + b.h + pad)
    }
    let best
    let score = Infinity
    for (const top of tops) {
      const y = clamp(top, pad, height - pad - h)
      const below = y > head.y
      const dy = below ? y - head.y : head.y - y - h
      if (dy < 4) continue
      for (const left of lefts) {
        const x = clamp(left, pad, width - pad - w)
        if (covered(boxes, x, y, w, h, pad - 0.1)) continue
        const reach = Math.abs(head.x - clamp(head.x, x + 18, x + w - 18))
        const blocked = covered(boxes, head.x - 6, below ? head.y : y + h, 12, dy)
        const cost =
          Math.abs(x - cx) * 0.24 + reach + Math.abs(dy - gap) + (below ? 120 : 0) + (blocked ? 200 : 0)
        if (cost < score) {
          best = { head, x, y, w, h, below }
          score = cost
        }
      }
    }
    if (best) boxes.push(best)
  }
  return boxes
}

// A single outline, including the pointer, avoids seams at fractional zoom.
function outline({ head, x, y, w, h, below }) {
  const tip = head.x - x
  const base = clamp(tip, 19, w - 19)
  const length = Math.min(36, below ? y - head.y : head.y - y - h)
  const end = clamp(tip, base - 42, base + 42)
  const tail = 'H' + (base + 8) + 'L' + end + ' ' + (h + length) + 'L' + (base - 8) + ' ' + h
  return `M10 0H${w - 10}Q${w} 0 ${w} 10V${h - 10}Q${w} ${h} ${w - 10} ${h}${tail}H10Q0 ${h} 0 ${h - 10}V10Q0 0 10 0Z`
}

function balloon(layer, report, agent) {
  const node = document.createElement('div')
  node.className = 'speech-bubble'
  node.dataset.speaker = report.key
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.append(path)
  const line = document.createElement('span')
  const name = document.createElement('b')
  name.textContent = agent.name || report.name
  if (/^#[a-f0-9]{6}$/i.test(agent.color)) name.style.setProperty('--shirt', agent.color)
  const header = document.createElement('div')
  header.className = 'say-who'
  header.append(name)
  const tag = document.createElement('small')
  tag.textContent = report.label || (report.shared ? 'Public chat' : 'Private')
  header.append(tag)
  node.dataset.kind = report.kind || 'chat'
  line.textContent = report.text
  node.append(svg, header, line)
  layer.append(node)
  return { node, path, svg, report, line, name: agent.name, color: agent.color }
}

export function createSpeech(canvas) {
  const layer = document.createElement('div')
  layer.className = 'office-speech'
  // Avoid reading out the same text twice when the chat panel is open.
  layer.setAttribute('aria-hidden', 'true')
  canvas.after(layer)
  const bubbles = new Map()
  let reports = []
  let roster = new Map()
  function update(agents, speech = []) {
    reports = speech
    roster = new Map(agents.map((a) => [a.key, a]))
    // Switching rooms or leaving Demo must retire speech immediately, even
    // when the next canvas frame is delayed by resizing or a view switch.
    for (const [key, bubble] of bubbles) {
      if (roster.has(key) && reports.some((r) => r.key === key && r.start === bubble.report.start))
        continue
      bubble.node.remove()
      bubbles.delete(key)
    }
  }
  function draw(now, width, height, locate) {
    if (!reports.length && !bubbles.size) return []
    const heads = []
    for (const report of visibleSpeech(reports, roster, now)) {
      const agent = roster.get(report.key)
      const pos = locate(agent)
      if (!pos || !(pos.x >= 0 && pos.x <= width && pos.y >= 0 && pos.y <= height)) continue
      let bubble = bubbles.get(agent.key)
      if (
        !bubble ||
        bubble.report.start !== report.start ||
        bubble.report.text !== report.text ||
        bubble.name !== agent.name ||
        bubble.color !== agent.color
      ) {
        bubble?.node.remove()
        bubble = balloon(layer, report, agent)
        bubbles.set(agent.key, bubble)
      }
      heads.push({ x: Math.round(pos.x), y: Math.round(pos.y), bubble })
    }
    for (const [key, bubble] of bubbles) {
      if (!heads.some((head) => head.bubble === bubble)) {
        bubble.node.remove()
        bubbles.delete(key)
      }
    }
    for (const head of heads) {
      head.w = head.bubble.node.offsetWidth
      head.h = head.bubble.node.offsetHeight
    }
    const boxes = placeSpeech(heads, width, height)
    for (const head of heads) {
      const { node, svg, path, report, line } = head.bubble
      const box = boxes.find((b) => b.head === head)
      if (!box) {
        node.style.visibility = 'hidden'
        continue
      }
      node.style.visibility = ''
      // Long replies page in place, keeping the tail attached to one speaker.
      const pages = Math.ceil(line.scrollHeight / Math.max(1, line.clientHeight))
      if (pages > 1) {
        const page = Math.floor((pages * (now - report.start)) / (report.until - report.start))
        line.scrollTop = page * line.clientHeight
      }
      node.style.transform = `translate(${box.x}px, ${box.y}px)`
      node.style.opacity = Math.min(1, (report.until - now) / 260)
      svg.style.transform = box.below ? 'scaleY(-1)' : ''
      const d = outline(box)
      if (path.getAttribute('d') !== d) path.setAttribute('d', d)
    }
    return boxes
  }
  return { update, draw, dispose: () => layer.remove() }
}

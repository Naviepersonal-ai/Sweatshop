// Desktop variant of web/logo.svg, rendered locally at the target pixel density.
const { crc32, deflateSync } = require('node:zlib')

function word(n) {
  const out = Buffer.alloc(4)
  out.writeUInt32BE(n)
  return out
}
function chunk(type, data) {
  const payload = Buffer.concat([Buffer.from(type), data])
  return Buffer.concat([word(data.length), payload, word(crc32(payload))])
}
function icon(size, template = false) {
  const stride = 4 * size + 1
  const pixels = Buffer.alloc(stride * size)
  function robot(x, y) {
    if (x >= 17 && x < 23 && y >= 0 && y < 6) return [239, 173, 103]
    if (x >= 7 && x < 33 && y >= 16 && y < 30) {
      if (y >= 19 && y < 26 && ((x >= 12 && x < 16) || (x >= 24 && x < 28))) return [153, 255, 227]
      return template ? null : [37, 51, 64]
    }
    if (
      (x >= 5 && x < 35 && y >= 10 && y < 32) ||
      (x >= 15 && x < 25 && y >= 6 && y < 10) ||
      (x >= 1 && x < 39 && y >= 14 && y < 32) ||
      (x >= 6 && x < 34 && y >= 32 && y < 37)
    )
      return [112, 223, 181]
    return null
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size - 0.5,
        v = (y + 0.5) / size - 0.5
      const i = y * stride + 4 * x + 1
      const scale = template ? 42 : 63
      const mark = robot(u * scale + 20, v * scale + 19)
      if (template) {
        if (mark) pixels[i + 3] = 255
        continue
      }
      const edge = (Math.abs(u) ** 4.8 + Math.abs(v) ** 4.8) ** (1 / 4.8)
      const alpha = Math.max(0, Math.min(1, (0.447 - edge) * size + 0.5))
      if (alpha === 0) continue
      const light = Math.max(0, 0.8 - Math.hypot(u + 0.16, v + 0.28))
      const rim = edge > 0.439 && v < 0 ? 24 : 0
      const color = mark || [23 + 24 * light + rim, 24 + 38 * light + rim, 37 + 42 * light + rim]
      pixels[i] = color[0]
      pixels[i + 1] = color[1]
      pixels[i + 2] = color[2]
      pixels[i + 3] = 255 * alpha
    }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([word(size), word(size), Buffer.from([8, 6, 0, 0, 0])])),
    chunk('IDAT', deflateSync(pixels, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}
module.exports = { icon }

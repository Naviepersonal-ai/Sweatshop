// Read only explicit inline image parts of a matched tool result. Never search
// transcript text, follow a URL, or look up a provider-supplied file or path.
import { crc32 } from 'node:zlib'

const maxBytes = 2 * 1024 * 1024
const maxEncoded = Math.ceil(maxBytes / 3) * 4
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
const withinBounds = (w, h) => w > 0 && h > 0 && w <= 8192 && h <= 8192 && w * h <= 16_777_216

// Validate containers and pixel bounds before a renderer tries to decode
// anything. Only static frames are supported. Never inflate pixel data here.
function png(bytes) {
  if (!bytes.subarray(0, 16).equals(pngHeader)) return false
  if (!withinBounds(bytes.readUInt32BE(16), bytes.readUInt32BE(20))) return false
  let pixels = false
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(i)
    const end = i + 8 + length
    if (end + 4 > bytes.length || crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end))
      return false
    const chunk = bytes.toString('latin1', i + 4, i + 8)
    if (chunk === 'IEND') return pixels && !length && end + 4 === bytes.length
    if (chunk === 'IDAT' && length) pixels = true
    if (chunk === 'acTL' || chunk === 'fcTL' || chunk === 'fdAT' || (chunk === 'IHDR' && i !== 8))
      return false
    i = end + 4
  }
  return false
}

function jpeg(bytes) {
  if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return false
  let frame = false
  let i = 2
  while (i + 4 < bytes.length && bytes[i] === 0xff) {
    while (bytes[i] === 0xff) i++
    const tag = bytes[i++]
    if (i + 2 > bytes.length) return false
    const length = bytes.readUInt16BE(i)
    if (length < 2 || i + length >= bytes.length - 2) return false
    if (tag === 0xda) return frame && length >= 8
    if (tag === 0xc0 || tag === 0xc1 || tag === 0xc2) {
      if (frame || length < 11 || !withinBounds(bytes.readUInt16BE(i + 5), bytes.readUInt16BE(i + 3)))
        return false
      frame = true
    }
    i += length
  }
  return false
}

function webp(bytes) {
  if (
    bytes.toString('latin1', 0, 4) !== 'RIFF' ||
    bytes.readUInt32LE(4) !== bytes.length - 8 ||
    bytes.toString('latin1', 8, 12) !== 'WEBP'
  )
    return false
  let frame = false
  let i = 12
  while (i + 8 <= bytes.length) {
    const tag = bytes.toString('latin1', i, i + 4)
    const length = bytes.readUInt32LE(i + 4)
    i += 8
    if (i + length > bytes.length || tag === 'ANIM' || tag === 'ANMF') return false
    if (tag === 'VP8X') {
      if (i !== 20 || length !== 10 || bytes[i] & 2) return false
      if (!withinBounds(bytes.readUIntLE(i + 4, 3) + 1, bytes.readUIntLE(i + 7, 3) + 1)) return false
    } else if (tag === 'VP8 ' || tag === 'VP8L') {
      if (frame) return false
      if (tag === 'VP8 ') {
        if (length <= 10 || bytes.readUIntBE(i + 3, 3) !== 0x9d012a) return false
        frame = withinBounds(bytes.readUInt16LE(i + 6) & 0x3fff, bytes.readUInt16LE(i + 8) & 0x3fff)
      } else {
        if (length <= 5 || bytes[i] !== 0x2f) return false
        const bits = bytes.readUInt32LE(i + 1)
        frame = withinBounds((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1)
      }
      if (!frame) return false
    }
    i += length + (length % 2)
  }
  return frame && i === bytes.length
}

const formats = new Map([
  ['image/png', png],
  ['image/jpeg', jpeg],
  ['image/webp', webp],
])
function inline(mime, data) {
  const valid = formats.get(mime)
  if (!valid || typeof data !== 'string' || data.length > maxEncoded || data.length % 4) return
  const bytes = Buffer.from(data, 'base64')
  if (bytes.length < 24 || bytes.length > maxBytes || !valid(bytes)) return
  // Buffer.from accepts whitespace, URL-safe alphabets and trailing junk.
  // Round-trip to reject those and detach the result from the original line.
  const canonical = bytes.toString('base64')
  if (canonical === data) return `data:${mime};base64,${canonical}`
}

function dataURL(value) {
  if (typeof value !== 'string' || value.length > maxEncoded + 23) return
  const match = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(value)
  if (match) return inline(match[1], value.slice(match[0].length))
}

// One visual per call. Prefer the final frame when a tool shows several steps.
function lastImage(parts, extract) {
  if (!Array.isArray(parts)) return extract(parts)
  for (let i = parts.length - 1; i >= 0; i--) {
    const image = extract(parts[i])
    if (image) return image
  }
}

// A bridge can preserve the original MCP image block instead of converting
// it to the provider's content format. Only accept explicit image parts.
function mcpImage(part) {
  if (part?.type === 'image' && part.source == null)
    return inline(part.mimeType ?? part.mime_type, part.data)
}

export function claudeImage(content) {
  return lastImage(content, (part) => {
    if (part?.type === 'image' && part.source?.type === 'base64')
      return inline(part.source.media_type, part.source.data)
    return mcpImage(part)
  })
}

export function codexImage(output) {
  if (typeof output === 'string') return dataURL(output)
  return lastImage(output, (part) => {
    // Some adapters retain the Chat Completions image_url envelope. Only
    // data URLs can pass validation. Never resolve a remote or local URL.
    if (part?.type === 'image_url') return dataURL(part.image_url?.url)
    // The Responses API uses input_image even in function and custom tool outputs.
    if (!part || (part.type != null && part.type !== 'input_image' && part.type !== 'image')) return
    if (part.type === 'image' && part.data) return mcpImage(part)
    return dataURL(part.image_url ?? part.image)
  })
}

export function geminiImage(call) {
  // Gemini may put images next to the functionResponse or in its parts.
  // A conflicting result ID invalidates even the unlabelled sibling parts.
  const parts = Array.isArray(call.result) ? call.result : [call.result]
  for (const part of parts) {
    if (part?.functionResponse != null && part?.function_response != null) return
    const response = part?.functionResponse ?? part?.function_response
    if (response?.id != null && response.id !== call.id) return
    if (response?.name != null && response.name !== call.name) return
  }
  const partImage = (part) => {
    if (part?.type != null) return mcpImage(part)
    const blob = part?.inlineData ?? part?.inline_data
    return inline(blob?.mimeType ?? blob?.mime_type, blob?.data)
  }
  return lastImage(parts, (part) => {
    const response = part?.functionResponse ?? part?.function_response
    return response ? lastImage(response.parts, partImage) : partImage(part)
  })
}

import { createServer } from 'node:http'
import { parseLogs } from './gemini.mjs'

export function listen(server, port = 0) {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve(server.address().port)
    })
  })
}
export async function bytes(req, limit) {
  if (Number(req.headers['content-length']) > limit) throw new Error('Request too large.')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('Request too large.')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function startCollector({ secret, port }, ingest) {
  const collector = createServer({ requestTimeout: 10000 }, async (req, res) => {
    const prefix = '/' + secret + '/v1/'
    const type = req.url.slice(prefix.length)
    if (
      req.headers.origin ||
      req.headers.host !== '127.0.0.1:' + collector.address()?.port ||
      req.method !== 'POST' ||
      !req.url.startsWith(prefix) ||
      !['logs', 'traces', 'metrics'].includes(type)
    ) {
      res.writeHead(404)
      res.end()
      return
    }
    try {
      if (type === 'logs') {
        const data = await bytes(req, 2097152)
        for (const event of parseLogs(data, req.headers['content-type'])) ingest(event)
      } else req.resume()
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('{}')
    } catch {
      res.writeHead(400)
      res.end()
    }
  })
  const actual = await listen(collector, port)
  return {
    url: 'http://127.0.0.1:' + actual + '/' + secret,
    port: actual,
    close() {
      collector.close()
      collector.closeAllConnections()
    },
  }
}

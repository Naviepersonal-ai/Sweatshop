// Optional document build. See TESTING.md for the local Mermaid installation.
import { chromium } from 'playwright-core'
import { readFileSync, mkdirSync } from 'node:fs'
import { strict as assert } from 'node:assert'
const source = readFileSync('ARCHITECTURE.md', 'utf8')
const graphs = [...source.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1].trim())
const notes = [
  [
    'The local office',
    'Sweatshop turns reports from your coding clients into a shared view of your crew. The demo creates its own workers inside the window. Only connected providers can put a worker in Live.',
  ],
  [
    'Who built each part',
    'Ten specialists worked in small batches. The arrows show which pieces they needed from one another, from shared contracts to desktop verification.',
  ],
  [
    'How an event reaches a desk',
    'The service checks a report before it changes a seat or counter. It commits that change to SQLite before asking the open office windows to refresh.',
  ],
  [
    'What a worker’s status means',
    'Each status comes from a reported event. Silence can mark a connection as stale. Only an explicit ending can establish a completion.',
  ],
  [
    'What stays on this Mac',
    'Rooms group people by provider and root session. Each person has a unique seat in their room. The history stores activity labels and timing without raw prompts, command arguments or model output.',
  ],
  [
    'Watching a desk and chatting locally',
    'The office requests recent tool reports for one worker. Messages stay on this device, where characters can reply using an on-device model.',
  ],
  [
    'From source to desktop',
    'The build bundles the office, assets and service in one app. Your database and approved configuration live outside the bundle, so they survive a replacement build.',
  ],
]
assert.equal(graphs.length, notes.length)
const logo = readFileSync('web/logo.svg', 'utf8')
const dm = readFileSync('dist/dm.woff2').toString('base64')
const mono = readFileSync('dist/mono.woff2').toString('base64')
const browser = await chromium.launch({ channel: process.env.HQ_BROWSER || 'chrome', headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1440 }, deviceScaleFactor: 1 })
  await page.route(/^https?:/, (route) => route.abort())
  await page.setContent(
    `<!doctype html><html><head><meta charset="utf-8"><title>Sweatshop · Architecture</title>
 <style>
 @font-face{font-family:DM;src:url(data:font/woff2;base64,` +
      dm +
      `);font-weight:100 1000}
 @font-face{font-family:IBM;src:url(data:font/woff2;base64,` +
      mono +
      `);font-weight:500}
 @page{margin:0}
 @page landscapeHQ{size:1390px 990px}
 @page portraitHQ{size:990px 1390px}
 @page squareHQ{size:1170px 1190px}
 *{box-sizing:border-box}
 body{font-family:DM,Arial,sans-serif;background:#f4f8f8;color:#172131;margin:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
 section{padding:40px 58px 30px;display:flex;flex-direction:column;break-after:page;background:#fafcfb}
 section:last-child{break-after:auto}
 section.wide{width:1390px;height:990px;page:landscapeHQ}
 section.tall{width:990px;height:1390px;page:portraitHQ}
 section.square{width:1170px;height:1190px;page:squareHQ}
 header,footer{display:flex;align-items:center;gap:12px}
 header{font-size:23px;font-weight:800;letter-spacing:-.8px}
 header svg{width:32px;height:32px}
 header span, footer{font:500 13px IBM,monospace;color:#516474;letter-spacing:1.1px;text-transform:uppercase}
 header span{padding-left:16px;border-left:1px solid #bdcdcb;margin-left:6px}
 header b{margin-left:auto;font:500 17px IBM,monospace;color:#036948}
 h1{font-size:43px;letter-spacing:-1.65px;line-height:1.12;margin:24px 0 10px}
 p{margin:0 0 22px;max-width:980px;color:#425164;font-size:19px;line-height:1.45}
 .chart{flex:1;min-height:0;background:white;border:1.5px solid #d9e4e0;border-radius:16px;padding:24px;display:grid;grid-template-rows:minmax(0,1fr);grid-template-columns:minmax(0,1fr);overflow:hidden}
 .chart>svg{max-width:none!important;width:100%;height:100%}
 footer{border-top:1px solid #d5e1dd;padding-top:16px;margin-top:25px}
 footer span{margin-left:auto}
 </style></head><body></body></html>`
  )
  await page.addScriptTag({ path: '.local/diagrams/node_modules/mermaid/dist/mermaid.min.js' })
  const checks = await page.evaluate(
    async ({ graphs, notes, logo }) => {
      await Promise.all([
        document.fonts.load('500 17px DM'),
        document.fonts.load('800 43px DM'),
        document.fonts.load('500 13px IBM'),
      ])
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        theme: 'base',
        fontFamily: 'DM,Arial,sans-serif',
        flowchart: {
          useMaxWidth: false,
          nodeSpacing: 26,
          rankSpacing: 37,
          padding: 11,
          curve: 'basis',
          htmlLabels: true,
        },
        sequence: {
          useMaxWidth: false,
          mirrorActors: false,
          wrap: true,
          width: 182,
          actorMargin: 52,
          diagramMarginX: 20,
          diagramMarginY: 14,
          messageMargin: 24,
        },
        themeVariables: {
          fontFamily: 'DM,Arial,sans-serif',
          fontSize: '17px',
          primaryColor: '#e1f8f0',
          primaryBorderColor: '#33856e',
          primaryTextColor: '#18352e',
          secondaryColor: '#fff2d8',
          secondaryTextColor: '#573817',
          tertiaryColor: '#eff4fb',
          tertiaryTextColor: '#26395b',
          tertiaryBorderColor: '#8fa5bf',
          lineColor: '#4d6575',
          edgeLabelBackground: '#ffffff',
          textColor: '#233a48',
          actorBkg: '#e1f8f0',
          actorBorder: '#33856e',
          actorTextColor: '#173a30',
          signalTextColor: '#233a48',
          noteBkgColor: '#fff0da',
          noteBorderColor: '#cd964a',
          background: '#ffffff',
          mainBkg: '#e1f8f0',
          nodeBorder: '#33856e',
          attributeBackgroundColorOdd: '#edf7f4',
          attributeBackgroundColorEven: '#ffffff',
        },
      })
      const results = []
      for (const [i, graph] of graphs.entries()) {
        await mermaid.parse(graph)
        const { svg } = await mermaid.render('hq' + i, graph)
        const n = ('0' + (i + 1)).slice(-2)
        const section = document.createElement('section')
        section.innerHTML =
          '<header>' +
          logo +
          'Sweatshop<span>Architecture</span><b>' +
          n +
          ' / 07</b></header><h1>' +
          notes[i][0] +
          '</h1><p>' +
          notes[i][1] +
          '</p><div class="chart">' +
          svg +
          '</div><footer>Sweatshop &nbsp; 1.5 <span>Engineering guide &nbsp; ' +
          n +
          '</span></footer>'
        document.body.append(section)
        const root = section.querySelector('.chart>svg'),
          { width, height } = root.viewBox.baseVal
        section.className = width / height > 1.35 ? 'wide' : width / height < 0.85 ? 'tall' : 'square'
        root.setAttribute('preserveAspectRatio', 'xMidYMid meet')
        root.removeAttribute('width')
        root.removeAttribute('height')
        const xml = new DOMParser().parseFromString(svg, 'image/svg+xml')
        if (
          !width ||
          !height ||
          section.querySelector('.error-icon,.error-text') ||
          xml.querySelector('parsererror')
        )
          throw Error('Invalid Mermaid chart ' + n)
        results.push([n, section.className, Math.round(width), Math.round(height)])
      }
      await document.fonts.ready
      return results
    },
    { graphs, notes, logo }
  )
  console.log('Rendered and validated Mermaid diagrams', checks)
  mkdirSync('release', { recursive: true })
  if (process.env.HQ_DIAGRAM_PREVIEW) {
    for (let i = 0; i < graphs.length; i++)
      await page
        .locator('section')
        .nth(i)
        .screenshot({ path: '.local/diagram-' + (i + 1) + '.png' })
  }
  const pdf = await page.pdf({
    path: 'release/Architecture.pdf',
    preferCSSPageSize: true,
    printBackground: true,
    tagged: true,
    outline: true,
  })
  const count = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length
  assert.equal(count, graphs.length)
  console.log('Valid seven-page architecture guide.')
} finally {
  await browser.close()
}

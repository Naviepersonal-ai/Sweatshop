import { startServer } from './index.mjs'
const app = await startServer()
console.log('Sweatshop is ready. Keep this private local link in this terminal.\n' + app.url)
for (const name of ['SIGINT', 'SIGTERM'])
  process.once(name, async () => {
    await app.close()
    process.exit(0)
  })

import { writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { scanPromptUsage } from './prompt-usage-scan'

const cloudRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const outputPath = join(cloudRoot, 'src', 'server', 'prompts', 'usage.json')
const usage = scanPromptUsage(cloudRoot)
writeFileSync(outputPath, `${JSON.stringify(usage, null, 2)}\n`, 'utf8')
console.log(`已写入 ${outputPath}（${Object.keys(usage).length} 条模板）`)

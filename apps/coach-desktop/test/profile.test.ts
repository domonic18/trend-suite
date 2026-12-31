import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import { syncProfileTemplate } from '../src/profile.js'

test('同步 profile 插件代码但保留学员偏好', async () => {
  const root = await mkdtemp(resolve(tmpdir(), 'coach-profile-'))
  const template = resolve(root, 'template')
  const destination = resolve(root, 'profiles/coach-desktop')
  await mkdir(resolve(template, 'node_modules/@trend-suite/coach'), { recursive: true })
  await mkdir(resolve(template, 'vendor'), { recursive: true })
  await mkdir(destination, { recursive: true })
  await writeFile(resolve(template, 'package.json'), '{"version":"new"}')
  await writeFile(resolve(template, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n')
  await writeFile(resolve(template, 'cordis.yml'), '[]\n')
  await writeFile(resolve(template, 'vendor/coach.tgz'), 'package')
  await writeFile(resolve(template, 'node_modules/@trend-suite/coach/index.js'), 'new plugin')
  await writeFile(resolve(destination, 'cordis.patch.yml'), '# 学员外观与布局偏好\n')

  await syncProfileTemplate(template, destination)

  assert.equal(await readFile(resolve(destination, 'package.json'), 'utf8'), '{"version":"new"}')
  assert.equal(
    await readFile(resolve(destination, 'node_modules/@trend-suite/coach/index.js'), 'utf8'),
    'new plugin',
  )
  assert.equal(
    await readFile(resolve(destination, 'cordis.patch.yml'), 'utf8'),
    '# 学员外观与布局偏好\n',
  )
})

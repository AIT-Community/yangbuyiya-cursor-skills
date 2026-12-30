import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  unlinkSync,
  mkdirSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReviewServer } from './service.mjs'
import { initProject, here, runtimeInfo } from './project.mjs'
import { findBrowser } from './export-media.mjs'
import { read } from './store.mjs'
import { migrateLegacy } from './legacy.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'review-flow-'))
const base = process.env.REVIEW_SCREENSHOTS
let browser, page
const service = createReviewServer()
try {
  await service.listen()
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const one = (s) => page.locator(s).first()
  const wait = async (s) => one(s).waitFor()
  const hit = (s) => page.getByRole('button', { name: s, exact: true }).first().click()
  const shot = async (s) => {
    if (base) await page.screenshot({ path: join(base, s + '.png') })
  }
  const open = async (root) => {
    await page.goto(service.register(root))
    await wait('.frame')
    await page.waitForTimeout(160)
  }
  const root = initProject(tmp, '折光 · 画布微调')
  const saved = () => read(root)
  const draft = () => saved().draft
  async function edit(fn) {
    const before = saved()
    const response = page.waitForResponse((r) => r.url().endsWith('/action'))
    await fn()
    const res = await response
    const body = await res.json()
    assert.ok(res.ok(), body.error)
    assert.ok(saved().draftRevision > before.draftRevision)
    await page.waitForTimeout(130)
  }
  const drag = async (s, dx) => {
    const b = await one(s).boundingBox()
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width / 2 + dx, b.y + b.height / 2, { steps: 7 })
    await page.mouse.up()
  }
  await open(root)
  await hit('轨道')
  await wait('.rail-set')
  await edit(() => drag('[data-id="glide"] [data-edge="right"]', -30))
  const m = draft().cursor.motions[1]
  assert.ok(m.duration < 1.9)
  assert.ok(Math.abs(m.via[0][2] / m.duration - 0.8 / 1.9) < 1e-6)
  assert.equal(draft().cursor.motions[2].start, 4.8)
  await edit(() => drag('.click-dot[data-id="start-design"]', 7))
  assert.ok(draft().cursor.clicks[0].at > 1.2)
  await edit(() => drag('[data-id="cue-1"] [data-edge="right"]', -18))
  assert.equal(draft().cues[0].text, saved().video.cues[0].text)
  await one('[data-id="glide"]').click()
  await wait('.motion')
  await page.waitForTimeout(250)
  await shot('phase2-tracks')
  await hit('字幕与配音')
  await wait('.speech')
  await one('.speech textarea').fill('纸鹤 · 已校对')
  await edit(() => hit('只改字幕'))
  assert.notEqual(draft().narration.lines[0].text, draft().cues[0].text)
  if (process.env.REVIEW_LOCAL_VOICE) {
    await page.locator('.speech textarea').last().fill('让灵感起飞')
    await hit('试听这段')
    await wait('.speech audio')
    await page.waitForFunction(() => document.querySelector('.speech audio')?.duration > 0)
    assert.equal(draft().audio, undefined)
    await hit('取消试听')
    assert.equal(draft().audio, undefined)
    await hit('试听这段')
    await wait('.speech audio')
    await shot('phase2-voice')
    await edit(() => hit('采用新配音和时序'))
    assert.ok(draft().audio)
    assert.equal(draft().cues[0].text, '纸鹤 · 已校对')
    await edit(() => drag('[data-kind="音频"] [data-edge="left"]', 12))
    assert.ok(draft().audioClip.inPoint > 0)
  }
  await page.reload()
  await wait('.frame')
  assert.equal(saved().version, 1)
  await hit('保存')
  await page.waitForFunction(() => document.querySelector('.badge').textContent.includes('V2'))
  assert.equal(saved().video.cues[0].text, '纸鹤 · 已校对')
  await hit('导出')
  await one('.modal select').selectOption('html')
  const dl = page.waitForEvent('download', { timeout: 30000 })
  await one('.modal .accent').click()
  const output = await dl
  assert.match(output.suggestedFilename(), /折光.*V2.*html/)
  assert.ok(readFileSync(await output.path(), 'utf8').includes('纸鹤 · 已校对'))
  const old = initProject(tmp, '旧运行库')
  copyFileSync(join(here, 'runtime/player-v1.js'), join(old, 'runtime/player.js'))
  const original = readFileSync(join(old, 'project.json'))
  await open(old)
  assert.equal(await page.locator('.track-switch').count(), 0)
  await one('.health').click()
  await hit('对比升级效果')
  assert.equal(await page.locator('.frame').count(), 2)
  await hit('取消升级')
  assert.deepEqual(readFileSync(join(old, 'project.json')), original)
  await hit('对比升级效果')
  const previousUrl = page.url()
  await hit('确认升级副本')
  await page.waitForURL((url) => url.href !== previousUrl)
  await wait('.track-switch')
  assert.deepEqual(readFileSync(join(old, 'project.json')), original)
  const copy = join(tmp, '旧运行库 · 升级版')
  assert.equal(read(copy).version, 2)
  await one('[title="版本历史"]').click()
  await page.locator('button.history').last().click()
  await hit('恢复此版本')
  await hit('确认恢复')
  await page.waitForFunction(() => document.querySelector('.badge').textContent.includes('V3'))
  assert.equal(runtimeInfo(copy, read(copy).video).old, true)
  const legacy = migrateLegacy(tmp, '旧画面', join(here, '..'))
  await open(legacy)
  await hit('标注')
  await wait('.composer')
  await one('.composer textarea').fill('调整画面')
  await hit('保存标注')
  await wait('.note')
  const source = structuredClone(saved().video)
  delete source.audio
  delete source.audioClip
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  mkdirSync(join(tmp, 'assets'))
  const logo = join(tmp, 'assets/icon.png')
  writeFileSync(logo, png)
  source.assets = [{ type: 'image', id: 'pic', path: 'assets/icon.png' }]
  source.scenes[0].elements.push({ id: 'icon', type: 'image', asset: 'pic', x: 0, y: 0, w: 12, h: 12 })
  const file = join(tmp, 'source.json')
  writeFileSync(file, JSON.stringify(source))
  const lost = initProject(tmp, '找回素材', file)
  const missing = join(lost, 'assets/icon.png')
  unlinkSync(missing)
  await open(lost)
  await one('.health').click()
  await page.locator('.picker input').last().setInputFiles(logo)
  await hit('恢复匹配原件')
  await page.waitForLoadState('load')
  assert.deepEqual(readFileSync(missing), png)
  assert.equal(read(lost).version, 1)
  assert.deepEqual(errors, [])
  console.log(
    '通过：轨道拖边与点击、独立字幕、后台导出、升级取消与恢复、旧画面标注、素材恢复。' +
      (process.env.REVIEW_LOCAL_VOICE ? '已验证本机试听、取消、采用及裁剪。' : ''),
  )
} catch (e) {
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-520))
    if (base) await page.screenshot({ path: join(base, 'stages-debug.png') })
  }
  throw e
} finally {
  await browser?.close()
  service.server.closeAllConnections()
  service.server.close()
  rmSync(tmp, { recursive: true, force: true, maxRetries: 4 })
}

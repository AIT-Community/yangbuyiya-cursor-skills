import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { convert, findBrowser } from './export-media.mjs'
import { initProject } from './project.mjs'
import { createReviewServer } from './service.mjs'

const temp = mkdtempSync(join(tmpdir(), 'review-video-preview-'))
const service = createReviewServer()
let browser
try {
  // Encode the source frame number as eight red/blue stripes. Swap the two
  // halves on the timeline so a decoder that ignores the cut cannot pass.
  const frames = Buffer.alloc(180 * 8 * 3)
  for (let i = 0; i < 180; i++) {
    for (let bit = 0; bit < 8; bit++) frames[(i * 8 + bit) * 3 + ((i >> bit) & 1 ? 0 : 2)] = 255
  }
  mkdirSync(join(temp, 'assets'))
  const path = 'assets/frames.mp4'
  convert(
    [
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-s',
      '8x1',
      '-r',
      '30',
      '-i',
      'pipe:0',
      '-vf',
      'scale=160:90:flags=neighbor',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      join(temp, path),
    ],
    frames,
  )
  const scenes = [0, 3].map((start, i) => ({
    id: 'scene-' + i,
    name: '分镜 ' + i,
    start,
    end: start + 3,
    background: '#fff',
    elements: [
      {
        id: 'clip-' + i,
        type: 'video',
        asset: 'movie',
        x: 0,
        y: 0,
        w: 160,
        h: 90,
        start,
        end: start + 3,
        inPoint: 3 - start,
      },
    ],
  }))
  const file = join(temp, 'source.json')
  writeFileSync(
    file,
    JSON.stringify({
      width: 160,
      height: 90,
      fps: 30,
      duration: 6,
      scenes,
      cues: [],
      assets: [{ id: 'movie', type: 'video', path, duration: 6 }],
    }),
  )
  const root = initProject(temp, '录屏连续预览', file)
  await service.listen()
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(service.register(root))
  await page.locator('canvas.frame').waitFor()
  await page.evaluate(() => {
    const ctx = document.querySelector('canvas.frame').getContext('2d')
    const ruler = document.querySelector('.ruler')
    window.sample = () => {
      const t = Number(ruler.getAttribute('aria-valuenow'))
      const expected = (Math.floor(t * 30 + 1e-8) + 90) % 180
      const line = ctx.getImageData(0, 45, 160, 1).data
      let actual = 0
      for (let i = 0; i < 8; ++i) {
        const x = (10 + i * 20) * 4
        const delta = line[x] - line[x + 2]
        if (Math.abs(delta) < 180) return { t, expected, actual: -1 }
        if (delta > 0) actual |= 1 << i
      }
      return { t, expected, actual }
    }
  })
  async function settled() {
    try {
      await page.waitForFunction(() => {
        const { expected, actual } = window.sample()
        return expected === actual
      })
    } catch (error) {
      assert.fail('暂停定位未到达目标帧 ' + JSON.stringify(await page.evaluate(() => window.sample())) + ' ' + error)
    }
  }
  await settled()
  await page.locator('select[title="播放速度"]').selectOption('1.5')
  const play = page.locator('button.play')
  await play.click()
  const samples = await page.evaluate(async () => {
    const result = []
    const deadline = performance.now() + 7000
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame)
      const sample = window.sample()
      result.push(sample)
      if (sample.t >= 4.4) break
    }
    return result
  })
  await play.click()
  assert.ok(samples.at(-1).t >= 4.4, '播放头未跨过分镜')
  assert.equal(samples.filter((s) => s.actual === -1).length, 0, '预览出现灰帧或空帧')
  for (const start of [0, 3]) {
    const live = samples.filter(({ t }) => t > start + 0.3 && t < start + 1.4)
    assert.ok(new Set(live.map((s) => s.actual)).size >= 4, '画面应持续更新')
    const synced = live.filter((s) => Math.abs(s.expected - s.actual) <= 6)
    assert.ok(synced.length >= live.length * 0.8, '画面应跟随倍速播放头和素材入点')
  }
  await settled()
  const bar = await page.locator('.ruler').boundingBox()
  // A 30 fps boundary at 44/30 s used to decode frame 43 after a seek.
  await page.mouse.click(bar.x + (bar.width * 4.48) / 6, bar.y + 4)
  await settled()
  assert.equal(await page.evaluate(() => window.sample().actual), 44)
  await page.mouse.down()
  await page.mouse.move(bar.x + bar.width * 0.25, bar.y + 4, { steps: 9 })
  await page.mouse.up()
  await settled()
  const paused = await page.evaluate(() => window.sample())
  assert.ok(Math.abs(paused.t - 1.5) < 0.05, '拖动应跳回第一镜')
  await page.locator('button[title="下一帧"]').click()
  await settled()
  assert.equal(await page.evaluate(() => window.sample().actual), paused.actual + 1)
  assert.deepEqual(errors, [])
  console.log('通过：录屏连续预览、倍速、跨镜入点、暂停、拖动定位及逐帧播放。')
} finally {
  await browser?.close()
  service.server.closeAllConnections()
  service.server.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}

// Use the packaged workbench, a fresh profile and disposable copies of the
// built-in sample. No user project or browser storage is involved.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { createReviewServer } from './service.mjs'
import { here, initProject } from './project.mjs'
import { read, act, diffPaths } from './store.mjs'
import { findBrowser } from './export-media.mjs'

const temp = mkdtempSync(join(tmpdir(), 'review-studio-browser-'))
const svc = createReviewServer()
const target = process.env.REVIEW_SCREENSHOTS
const timeout = 9000
let browser, page
try {
  const origin = await svc.listen()
  const root = initProject(temp, '周末出走', join(here, 'runtime/studio.json'))
  const url = svc.register(root)
  const original = readFileSync(join(root, 'project.json'))
  const changes = () => read(root).draft
  const official = () => read(root).video
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    permissions: ['clipboard-write', 'clipboard-read'],
  })
  page = await context.newPage()
  const failed = []
  page.setDefaultTimeout(timeout)
  page.on('pageerror', (e) => failed.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) failed.push(r.status() + ' ' + r.url())
  })
  page.on('console', (m) => {
    if (m.type() === 'error') failed.push(m.text())
  })
  const one = (s) => page.locator(s).first()
  const btn = (name) => page.getByRole('button', { name, exact: true }).first()
  const title = (name) => one('button[title="' + name + '"]')
  const capture = async (name) => {
    if (!target) return
    await page.waitForTimeout(220)
    await page.screenshot({ path: join(target, 'studio-' + name + '.png') })
  }
  async function edited(action) {
    const post = page.waitForResponse((r) => r.url() === url + 'action' && r.request().method() === 'POST')
    await action()
    const res = await post
    assert.ok(res.ok(), (await res.text()).slice(0, 130))
    await page.waitForTimeout(80)
  }
  async function waitStill() {
    if (await title('暂停').count()) await title('暂停').click()
  }
  async function mark(x1, y1, x2, y2) {
    const box = await one('.overlay').boundingBox()
    await page.mouse.move(box.x + box.width * x1, box.y + box.height * y1)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width * x2, box.y + box.height * y2, { steps: 6 })
    await page.mouse.up()
    await one('.thumb img').waitFor()
  }
  await page.goto(url + '?time=2.7&tracks=1')
  await one('.actions .entry.grab.current').waitFor()
  assert.equal(await page.locator('.scenes .scene').count(), 7)
  assert.equal(await page.locator('.seam.active').count(), 6)
  const aux = page.getByRole('switch')
  assert.equal(await aux.count(), 3)
  const frame = () => one('canvas.frame').evaluate((c) => c.toDataURL())
  const clean = await frame()
  for (let i = 0; i < 3; i++) await aux.nth(i).click()
  await capture('helpers')
  assert.equal(await frame(), clean, '轨迹或安全框被绘入成片')
  const save = page.waitForEvent('download')
  await title('保存当前帧').click()
  const raw = readFileSync(await (await save).path()).toString('base64')
  // Compare two captures from the same rendering path. A mounted canvas
  // and a detached PNG canvas may rasterize glyph edges differently.
  for (let i = 0; i < 3; i++) await aux.nth(i).click()
  const cleanSave = page.waitForEvent('download')
  await title('保存当前帧').click()
  const reference = readFileSync(await (await cleanSave).path())
  assert.equal(reference.readUInt32BE(16), 1280)
  assert.equal(reference.readUInt32BE(20), 720)
  assert.equal(raw === reference.toString('base64'), true, '预览辅助不得进入快照')
  assert.deepEqual(readFileSync(join(root, 'project.json')), original)
  await page.mouse.move(200, 20)
  await capture('desk')
  await page.locator('.scene').nth(1).click()
  assert.equal(await one('.controls .time').evaluate((el) => el.firstChild.textContent.trim()), '00:05:15')
  await page.locator('.scene').nth(4).click()
  const timelineWidth = (await one('.timeline').boundingBox()).width
  await title('放大时间轴').click()
  await title('放大时间轴').click()
  const zoomed = await one('.timeline').boundingBox()
  assert.ok(Math.abs(zoomed.width - 4 * timelineWidth) < 2)
  const beforeTime = await one('.controls .time').innerText()
  const offset = await one('.time-window').evaluate((el) => el.scrollLeft)
  assert.ok(offset > 0)
  const marker = await one('.needle').boundingBox()
  assert.ok(marker.x > 300 && marker.x < 1200, '放大需保留播放头')
  const lane = await one('.rail-set .name').boundingBox()
  assert.ok(lane.x >= 0 && lane.x < 100, '放大后轨道名称必须仍然可见')
  await capture('zoom')
  const bounds = await one('.time-window').boundingBox()
  const anchor = marker.x - 98
  const atAnchor = (box) => ((anchor - box.x) / box.width) * 32
  await page.mouse.move(anchor, marker.y + 18)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, -100)
  await page.keyboard.up('Control')
  await page.waitForFunction((w) => document.querySelector('.timeline').clientWidth > w * 7, timelineWidth)
  await page.waitForFunction(() =>
    Array.from(document.querySelectorAll('.ruler span')).some((s) => s.textContent.length === 8),
  )
  assert.ok(
    Math.abs(atAnchor(await one('.timeline').boundingBox()) - atAnchor(zoomed)) < 1 / 30,
    '滚轮缩放需锚定指针下的画面',
  )
  const labels = await page.locator('.ruler span').evaluateAll((all) =>
    all.map((el) => {
      const r = el.getBoundingClientRect()
      return [r.left, r.right]
    }),
  )
  assert.ok(
    labels.length > 2 &&
      labels.every(([l, r]) => l >= lane.x + lane.width - 1 && r <= bounds.x + bounds.width + 1),
    '时间轴刻度必须完整可见',
  )
  await title('显示整片').click()
  assert.equal(await one('.controls .time').innerText(), beforeTime)
  assert.equal(await one('.time-window').evaluate((el) => el.scrollLeft), 0)
  await page.keyboard.press('m')
  await one('.composer').waitFor()
  await page.keyboard.press('Escape')
  await title('关闭面板').click()
  assert.deepEqual(readFileSync(join(root, 'project.json')), original)

  await one('.entry.grab .go').click()
  await one('.motion-name input').waitFor()
  await capture('drag')
  await edited(async () => {
    await one('.motion-name input').fill('把票拿起来')
    await one('.motion-name input').press('Tab')
  })
  assert.equal(changes().cursor.motions[2].name, '把票拿起来')
  await title('关闭面板').click()
  await one('.entries').getByText('把票拿起来', { exact: true }).waitFor()
  await page.locator('.seam').first().click()
  await one('.cuts .slide.chosen').waitFor()
  const before = changes()
  await edited(() => one('.cuts .card').click())
  await waitStill()
  assert.equal(changes().scenes[0].transition.type, 'card')
  assert.equal(changes().duration, before.duration)
  assert.deepEqual(changes().cursor, before.cursor)
  assert.deepEqual(changes().cues, before.cues)
  await edited(async () => {
    const length = page.getByLabel('转场秒数')
    await length.fill('0.8')
    await length.press('Tab')
  })
  assert.equal(changes().scenes[0].transition.duration, 0.8)
  await capture('transition')
  await title('关闭面板').click()
  await btn('运镜').click()
  await edited(() => one('[data-camera="push"]').click())
  await waitStill()
  assert.ok(changes().scenes.some((s) => s.camera.keyframes.zoom.some((f) => f.value > 1.15)))
  await one('.camera-key').waitFor()
  await capture('camera')
  await title('关闭面板').click()
  await one('.header-compare').click()
  await page.locator('canvas.frame').nth(1).waitFor()
  assert.equal(await page.getByLabel('选择预览版本').inputValue(), 'draft')
  await btn('返回编辑').click()
  await edited(() => btn('保存').click())
  const saved = official()
  assert.equal(read(root).version, 2)
  await page.reload()
  await one('.frame').waitFor()
  assert.equal(official().cursor.motions[2].name, '把票拿起来')
  await page.getByLabel('选择预览版本').selectOption('version:1')
  await one('.tools button[title="左右对比"]').click()
  await page.locator('canvas.frame').nth(1).waitFor()
  await one('[title="关闭面板"]').click()
  assert.deepEqual(official(), saved)

  const previous = join(temp, '对照.mp4')
  execFileSync(
    process.env.FFMPEG_PATH || 'ffmpeg',
    [
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=240x136:rate=30:duration=4',
      '-an',
      '-pix_fmt',
      'yuv420p',
      previous,
    ],
    { windowsHide: true },
  )
  const requests = []
  const collect = (req) => {
    if (req.method() === 'POST') requests.push(req.url())
  }
  page.on('request', collect)
  await one('input[type=file]').setInputFiles(previous)
  await one('.board video').waitFor()
  await page.waitForFunction(() => {
    const film = document.querySelector('.board video')
    return film?.readyState >= 2 && Math.abs(film.currentTime - 2.7) < 0.08
  })
  await title('下一帧').click()
  await page.waitForFunction(() => Math.abs(document.querySelector('video').currentTime - 82 / 30) < 0.01)
  assert.equal(await one('.board video').evaluate((v) => v.muted), true)
  await capture('reference')
  await title('移除本机参考').click()
  page.off('request', collect)
  assert.deepEqual(requests, [])
  assert.deepEqual(official(), saved)

  await btn('标注').click()
  await mark(0.55, 0.18, 0.93, 0.73)
  await one('.composer textarea').fill('把票面靠左一点，手势别动。')
  await capture('annotate')
  await one('.thumb').click()
  await one('.shot img').waitFor()
  await page.keyboard.press('Escape')
  await one('.composer textarea').press('Control+Enter')
  await one('.staged').waitFor()
  await btn('添加标注').click()
  await mark(0.16, 0.38, 0.16, 0.38)
  await one('.composer textarea').fill('标题第二行稍微右移。')
  await btn('保存标注').click()
  await page.locator('.staged').nth(1).waitFor()
  await page.getByLabel('选中标注 2').uncheck()
  const directive = '保留配音、蓝白指针和总时长。'
  await page.getByLabel('本批统一要求').fill(directive)
  await title('展开意见列表').click()
  await capture('batch')
  await one('.ref-buttons button').nth(0).click()
  await one('.shot img').waitFor()
  await page.keyboard.press('Escape')
  await btn('复制图文').click()
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('票面'))
  await edited(() => btn('提交 1 条意见').click())
  await page.reload()
  await one('.notes-btn').click()
  await one('.pending').waitFor()
  assert.equal(await one('.staged input').isChecked(), false)
  const first = read(root).items[0]
  assert.equal(first.directive, directive)
  assert.equal(first.anchor.frame, 82)
  assert.ok(first.anchor.rect)
  assert.equal(read(root).items.length, 1)
  await one('.batch-check input').check()
  await edited(() => btn('提交 1 条意见').click())
  assert.equal(read(root).items[1].directive, undefined)
  await title('关闭面板').click()
  await one('.actions').waitFor()
  const { items } = act(root, { type: 'claim', id: first.id })
  const patch = structuredClone(saved)
  patch.cursor.motions[2].to[0] -= 90
  const attempt = items[0].attempt
  act(root, {
    type: 'result',
    id: first.id,
    round: 1,
    attempt,
    summary: '落点向左移 90 像素',
    paths: diffPaths(saved, patch),
    video: patch,
  })
  await one('.tools button[title="左右对比"]').waitFor()
  await one('.header-compare').click()
  await page.locator('canvas.frame').nth(1).waitFor()
  assert.deepEqual(official(), saved, '自动预览不得写入正式版')
  await capture('compare')
  await edited(() => btn('接受修改').click())
  assert.deepEqual(official(), patch)
  assert.equal(read(root).version, 3)
  // Inspect the browser's real media elements, including its mute flag and
  // current time, without changing the operating system's output device.
  await page.addInitScript(() => {
    window.playbackTest = []
    window.Audio = new Proxy(window.Audio, {
      construct(Target, args) {
        const audio = new Target(...args)
        window.playbackTest.push(audio)
        return audio
      },
    })
  })
  await page.goto(url + '?mix=1&tracks=1')
  await one('.mix').waitFor()
  await one('[data-kind="音乐"] canvas.waveform').waitFor()
  await page.waitForFunction(() => !document.querySelector('.wave-status'))
  await title('播放').click()
  await page.waitForFunction(
    () => window.playbackTest.filter((s) => !s.paused && !s.muted && s.currentTime > 0.65).length >= 2,
  )
  await page.waitForFunction(() =>
    document.querySelector('.monitor-sound')?.textContent.includes('音频播放中'),
  )
  await page.waitForFunction(() =>
    window.playbackTest.some((s) => s.src.includes('studio-click') && s.currentTime > 0),
  )
  const gain = await page.evaluate(
    () => window.playbackTest.find((s) => s.src.includes('studio-music')).volume,
  )
  assert.ok(Math.abs(gain - 0.66 * 0.55) < 1e-5)
  await title('静音').click()
  await page.waitForFunction(() => window.playbackTest.filter((s) => !s.paused && s.muted).length >= 2)
  await title('取消静音').click()
  await page.waitForFunction(() => window.playbackTest.filter((s) => !s.paused && !s.muted).length >= 2)
  await title('暂停').click()
  await capture('mix')
  const text = one('.speech textarea')
  await text.fill('混音时，这句尚未提交的字幕要保留。')
  await edited(() => title('静音音乐').click())
  assert.equal(changes().music.volume, 0)
  assert.equal(await text.inputValue(), '混音时，这句尚未提交的字幕要保留。')
  await edited(() => title('恢复音乐').click())
  assert.equal(changes(), null)
  await edited(() => page.getByLabel('自动避让旁白').uncheck())
  assert.equal(changes().music.duck, false)
  await edited(() => page.getByLabel('自动避让旁白').check())
  await edited(() => one('.music-import input').setInputFiles(join(here, 'runtime/assets/studio-music.mp3')))
  assert.match(changes().music.asset, /^music-[a-f0-9]{64}$/)
  await edited(() => title('移除背景音乐').click())
  assert.equal(changes().music, undefined)
  assert.equal(await page.locator('[data-kind="音乐"]').count(), 0)
  await edited(() => page.keyboard.press('Control+z'))
  assert.ok(changes().music)
  await edited(() => page.keyboard.press('Control+z'))
  assert.equal(changes(), null)
  assert.deepEqual(official(), patch)
  for (const [width, height] of [
    [1280, 720],
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto(url + '?time=2.7')
    await one('canvas.frame').waitFor()
    const overflow = await page.evaluate(() =>
      ['header', 'nav', '.controls', '.timeline-pane'].filter((q) => {
        const e = document.querySelector(q)
        return e.scrollWidth > e.clientWidth + 1
      }),
    )
    assert.deepEqual(overflow, [], String(width))
  }
  assert.ok(url.startsWith(origin))
  assert.deepEqual(failed, [])
  console.log(
    '通过：动效样片、画布辅助与快照、时间轴缩放、重命名、转场、运镜、历史、临时对比、本地截图、勾选批次、候选保护、实际音轨播放、静音与混音、配乐导入与撤销、4 档屏幕。',
  )
} catch (e) {
  if (target && page) await page.screenshot({ path: join(target, 'studio-failure.png') }).catch(() => {})
  throw e
} finally {
  await browser?.close()
  svc.server.closeAllConnections()
  svc.server.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}

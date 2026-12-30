import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as api from '../../assets/cursor/index.js'
import { createReviewServer } from './service.mjs'
import { here, initProject } from './project.mjs'
import { read } from './store.mjs'
import { findBrowser } from './export-media.mjs'

const temp = mkdtempSync(join(tmpdir(), 'review-canvas-'))
const server = createReviewServer()
let browser, page
const errors = []
try {
  const sample = JSON.parse(readFileSync(join(here, 'runtime/demo.json'), 'utf8'))
  delete sample.cursor.tag
  const launch = sample.scenes[0].elements[2]
  const file = join(temp, 'demo.json')
  writeFileSync(file, JSON.stringify(sample))
  const root = initProject(temp, '画布手调', file)
  const current = () => {
    const s = read(root)
    return s.draft || s.video
  }
  const headline = () => current().scenes[0].elements[0]
  await server.listen()
  const url = server.register(root)
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(3800)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(res.status() + ' ' + res.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const overlay = page.locator('.overlay')
  const mouse = page.mouse
  async function point(x, y) {
    const b = await overlay.boundingBox()
    return [b.x + (b.width * x) / sample.width, b.y + (b.height * y) / sample.height]
  }
  async function drag(x, y, dx, dy, cancel = false) {
    await mouse.move(...(await point(x, y)))
    await mouse.down()
    await mouse.move(...(await point(x + dx, y + dy)), { steps: 10 })
    if (cancel) await page.keyboard.press('Escape')
    await mouse.up()
  }
  async function edit(run) {
    const prev = read(root).draftRevision
    const sent = page.waitForResponse((r) => r.url().endsWith('/action') && r.request().method() === 'POST')
    await run()
    const response = await sent
    const data = await response.json()
    assert.ok(response.ok(), data.error)
    await page.waitForTimeout(90)
    assert.equal(read(root).draftRevision, prev + 1, '每次操作应只产生一次草稿修改')
  }
  const screenshot = async (name) => {
    if (process.env.REVIEW_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.REVIEW_SCREENSHOTS, name + '.png') })
  }
  const undo = () => edit(() => page.locator('button[title="撤销"]').click())
  await page.goto(url)
  await overlay.waitFor()
  await page.waitForTimeout(100)
  await mouse.dblclick(...(await point(230, 250)))
  const inline = page.locator('.inline-text')
  await inline.fill('标题 Esc 取消')
  await inline.press('Escape')
  assert.deepEqual(headline(), sample.scenes[0].elements[0])
  await mouse.dblclick(...(await point(230, 250)))
  await inline.fill('纸上的新旅程')
  await page.route('**/action', (route) => route.abort(), { times: 1 })
  await inline.press('Enter')
  await page.getByRole('alertdialog').waitFor()
  assert.deepEqual(headline(), sample.scenes[0].elements[0])
  const download = page.waitForEvent('download')
  await button('下载手调 JSON').click()
  assert.equal(
    JSON.parse(readFileSync(await (await download).path(), 'utf8')).scenes[0].elements[0].text,
    '纸上的新旅程',
  )
  await edit(() => button('重试保存草稿').click())
  assert.equal(headline().text, '纸上的新旅程')
  const oldX = headline().x
  await drag(210, 250, 38, 15, true)
  assert.equal(headline().x, oldX)
  await edit(() => drag(210, 250, 50, 10))
  const moved = headline()
  assert.ok(Math.abs(moved.x - oldX - 50) < 2)
  assert.equal(moved.keyframes, undefined)
  await edit(() => drag(moved.x + moved.w, moved.y + moved.h, 30, 15))
  assert.ok(headline().w > moved.w && headline().size > moved.size)
  await undo()
  assert.deepEqual(headline(), moved)
  await edit(() => button('锁定').click())
  await drag(210, 250, 48, 10)
  assert.equal(headline().x, moved.x)
  await edit(() => button('解锁').click())
  await page.locator('button.play').click()
  await page.waitForTimeout(320)
  await mouse.click(...(await point(210, 250)))
  await page.locator('button.play[title="播放"]').waitFor()
  await button('自动关键帧').click()
  await edit(() => drag(210, 250, 46, 20))
  const track = headline().keyframes.x
  assert.deepEqual(track[0], { time: 0, value: moved.x })
  assert.ok(track[1].time > 0 && track[1].value > moved.x)
  const fullscreen = page.locator('button[title="全屏"]')
  await fullscreen.click()
  await page.locator('.desk:fullscreen .frame').waitFor()
  assert.equal(await page.locator('.float-tools').isVisible(), false)
  assert.equal(await overlay.isVisible(), false)
  await fullscreen.click()
  await overlay.waitFor()
  await screenshot('phase2-keyframes')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(100)
  await button('图层').click()
  await button('鼠标指针').click()
  await page.waitForTimeout(100)
  await page.locator('.float-tools button').first().click()
  assert.equal(await inline.inputValue(), 'Cursor')
  await inline.fill('主讲人')
  await edit(() => inline.press('Enter'))
  assert.equal(current().cursor.tag.text, '主讲人')
  const currentTime = track[1].time
  const tagPosition = () => globalThis.ReviewPlayer.frame(current(), currentTime, api).tag
  const tag = tagPosition()
  await edit(() => drag(tag.x + tag.w * 0.7, tag.y + tag.h / 2, 80, 40))
  assert.ok(tagPosition().x > tag.x + 75)
  const shifted = tagPosition()
  await mouse.dblclick(...(await point(shifted.x + shifted.w / 2, shifted.y + shifted.h / 2)))
  await inline.fill('主持人')
  await edit(() => inline.press('Enter'))
  assert.equal(current().cursor.tag.text, '主持人')
  await edit(() => page.locator('.right').getByRole('button', { name: '删除名牌' }).click())
  assert.equal(current().cursor.tag, undefined)
  assert.deepEqual(current().cursor.clicks, sample.cursor.clicks)
  await undo()
  assert.equal(current().cursor.tag.text, '主持人')
  await page.locator('.layer-list button').filter({ hasText: 'glide' }).click()
  await page.waitForTimeout(120)
  const glide = () => current().cursor.motions[1]
  const pose = globalThis.ReviewPlayer.path(current(), glide(), api)(2.83)
  await mouse.move(...(await point(pose.x, pose.y)))
  await screenshot('phase2-trajectory')
  await edit(() => drag(pose.x, pose.y, 0, 75))
  assert.equal(glide().bends.length, 1)
  assert.deepEqual(glide().via, sample.cursor.motions[1].via)
  assert.deepEqual(current().cursor.clicks, sample.cursor.clicks)
  await button('对比原轨迹').click()
  await button('完整路径').click()
  await screenshot('phase2-compare')
  await undo()
  assert.deepEqual(glide(), sample.cursor.motions[1])
  await edit(async () => mouse.dblclick(...(await point(pose.x, pose.y))))
  assert.equal(glide().via.length, 3)
  await undo()
  await edit(() => drag(535, 493, -40, -30))
  assert.ok(glide().via[0][0] < 505)
  assert.equal(glide().via[0][2], 0.8)
  await undo()
  page.once('dialog', (dialog) => dialog.accept())
  await button('手绘').click()
  await edit(async () => {
    await mouse.move(...(await point(285, 480)))
    await mouse.down()
    for (const [x, y] of [
      [365, 370],
      [600, 250],
      [720, 165],
      [930, 326],
    ])
      await mouse.move(...(await point(x, y)), { steps: 8 })
    await mouse.up()
  })
  assert.ok(glide().via.length >= 2)
  assert.equal(glide().from, 'launch')
  assert.deepEqual(glide().to, [940, 330])
  await undo()
  await page.reload()
  await overlay.waitFor()
  assert.equal(current().cursor.tag.text, '主持人')
  assert.deepEqual(headline().keyframes.x, track)
  // Exercise the same project at a different display scale, including a
  // layer behind another button, then negotiate a cursor-only runtime.
  const overlap = structuredClone(sample)
  overlap.scenes[0].elements.push({ ...launch, id: 'launch-copy', name: '重叠按钮', text: '重叠按钮' })
  // The second video frame is between two camera keys. Screen coordinates
  // here have both a translation and a zoom before CSS scaling.
  const keys = (a, b) => [
    { time: 0, value: a },
    { time: 2 / 24, value: b },
  ]
  overlap.scenes[0].camera = {
    x: 0,
    y: 0,
    zoom: 1,
    keyframes: { x: keys(0, 46), y: keys(0, -176), zoom: keys(1, 1.5) },
  }
  writeFileSync(file, JSON.stringify(overlap))
  const layers = initProject(temp, '重叠对象', file)
  await page.setViewportSize({ width: 1160, height: 780 })
  await page.goto(server.register(layers))
  await overlay.waitFor()
  await page.locator('button[title="下一帧"]').click()
  await button('图层').click()
  await page.locator('.layer-list button').filter({ hasText: '开始创作' }).click()
  await page.waitForTimeout(100)
  const movedLayer = page.waitForResponse((r) => r.url().endsWith('/action'))
  await drag(165 * 1.25 + 23, 465 * 1.25 - 88, 85, -35)
  assert.ok((await movedLayer).ok())
  const buttonAfterDrag = read(layers).draft.scenes[0].elements[2]
  assert.ok(Math.abs(buttonAfterDrag.x - launch.x - 68) < 3)
  assert.ok(Math.abs(buttonAfterDrag.y - launch.y + 28) < 3)
  await page.waitForTimeout(100)
  const sized = page.waitForResponse((r) => r.url().endsWith('/action'))
  await drag((buttonAfterDrag.x + launch.w) * 1.25 + 23, (buttonAfterDrag.y + launch.h) * 1.25 - 88, 45, 25)
  assert.ok((await sized).ok())
  const updated = read(layers).draft
  assert.ok(Math.abs(updated.scenes[0].elements[2].w - launch.w - 36) < 3)
  assert.ok(Math.abs(updated.scenes[0].elements[2].h - launch.h - 20) < 3)
  assert.equal(updated.scenes[0].elements.at(-1).x, launch.x)
  assert.deepEqual(updated.scenes[0].camera, overlap.scenes[0].camera)
  const click = updated.cursor.clicks[0]
  const at = globalThis.ReviewPlayer.eventTime(click.at, updated.fps)
  const tip = globalThis.ReviewPlayer.motion(updated, api)(at)
  const expected = globalThis.ReviewPlayer.anchor(updated.scenes[0].elements[2])
  assert.ok(Math.abs(tip.x - (expected.x * 1.5 + 46)) < 1e-6)
  assert.ok(Math.abs(tip.y - (expected.y * 1.5 - 176)) < 1e-6)
  await screenshot('phase2-camera')
  // Both passes occupy the same pixels. A drag from the return leg must not
  // change even one sample of the outward leg or break the subsequent click.
  const folded = structuredClone(sample)
  const y = globalThis.ReviewPlayer.anchor(launch).y
  folded.cursor.motions = [
    { id: 'back', start: 0, duration: 4, from: 'launch', to: 'launch', via: [[930, y, 2]] },
  ]
  folded.cursor.clicks = [{ id: 'hit', target: 'launch', at: 4.1 }]
  writeFileSync(file, JSON.stringify(folded))
  const foldedRoot = initProject(temp, '折返轨迹', file)
  await page.goto(server.register(foldedRoot))
  await overlay.waitFor()
  await button('图层').click()
  const ruler = await page.locator('.timeline').boundingBox()
  await mouse.click(ruler.x + (ruler.width * 3.3) / folded.duration, ruler.y + 40)
  await button('鼠标指针').click()
  await page.waitForTimeout(100)
  await mouse.move(...(await point(645, y)))
  await page.waitForFunction(() => {
    const line = document.querySelector('.overlay canvas')
    const x = Math.round((line.width * 645) / 1280)
    const y = Math.round((line.height * 483) / 720)
    const [r, g, b] = line.getContext('2d').getImageData(x, y, 1, 1).data
    return r > 230 && g < 140 && b < 80
  })
  const bend = page.waitForResponse((r) => r.url().endsWith('/action'))
  await drag(645, y, 0, -95)
  assert.ok((await bend).ok())
  const pulled = read(foldedRoot).draft
  assert.ok(pulled.cursor.motions[0].bends[0].at > 2)
  const before = globalThis.ReviewPlayer.motion(folded, api)
  const after = globalThis.ReviewPlayer.motion(pulled, api)
  for (let f = 0; f <= 48; f++) assert.deepEqual(after(f / 24), before(f / 24))
  assert.deepEqual(after(99 / 24), before(99 / 24))
  await page.waitForTimeout(100)
  await screenshot('phase2-return')
  writeFileSync(file, JSON.stringify(sample))
  const limited = initProject(temp, '仅鼠标', file)
  writeFileSync(join(limited, 'runtime/manifest.json'), JSON.stringify({ mode: 'cursor', api: 1 }))
  await page.goto(server.register(limited))
  await overlay.waitFor()
  await page.waitForTimeout(80)
  await drag(220, 240, 45, 20)
  await mouse.dblclick(...(await point(210, 250)))
  assert.equal(await inline.count(), 0)
  assert.equal(read(limited).draft, null)
  await mouse.click(...(await point(290, 505)))
  await page.locator('.motion').waitFor()
  assert.equal(await page.locator('.field').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    '通过画布编辑验证。支持双击、取消、拖动与缩放、锁定、逐次撤销、播放中点选、全屏、关键帧、名牌增删改、局部拉线、对比、加点、手绘、重开草稿、运镜中编辑重叠图层和仅鼠标模式。',
  )
} catch (error) {
  console.error(errors)
  if (page) {
    console.error((await page.locator('body').innerText()).slice(-800))
    if (process.env.REVIEW_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.REVIEW_SCREENSHOTS, 'canvas-failure.png') })
  }
  throw error
} finally {
  await browser?.close()
  server.server.closeAllConnections()
  server.server.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}

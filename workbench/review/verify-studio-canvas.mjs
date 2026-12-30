import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReviewServer } from './service.mjs'
import { here, initProject } from './project.mjs'
import { read } from './store.mjs'
import { findBrowser } from './export-media.mjs'
import { check } from './runtime/check.mjs'

const temp = mkdtempSync(join(tmpdir(), 'review-studio-canvas-'))
const server = createReviewServer()
let browser, page
const errors = []
const screenshot = async (name) => {
  if (process.env.REVIEW_SCREENSHOTS && page)
    await page.screenshot({ path: join(process.env.REVIEW_SCREENSHOTS, name + '.png') })
}
try {
  const sample = JSON.parse(readFileSync(join(here, 'runtime/demo.json'), 'utf8'))
  sample.cursor.clicks[0].fixed = true
  const file = join(temp, 'demo.json')
  writeFileSync(file, JSON.stringify(sample))
  const root = initProject(temp, '组合与手势', file)
  const current = () => {
    const s = read(root)
    return s.draft ?? s.video
  }
  const scene = () => current().scenes[0]
  const motion = () => current().cursor.motions.find((m) => m.type === 'drag')
  await server.listen()
  const url = server.register(root)
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5500)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
  const button = (name) => page.getByRole('button', { name, exact: true }).first()
  const control = (name) => page.getByRole('combobox', { name, exact: true })
  const overlay = page.locator('.overlay')
  const { mouse, keyboard } = page
  async function point(x, y) {
    const b = await overlay.boundingBox()
    return [b.x + (b.width * x) / sample.width, b.y + (b.height * y) / sample.height]
  }
  async function tap(x, y, shift = false) {
    if (shift) await keyboard.down('Shift')
    await mouse.click(...(await point(x, y)))
    if (shift) await keyboard.up('Shift')
  }
  async function drag(x, y, x2, y2) {
    await mouse.move(...(await point(x, y)))
    await mouse.down()
    await mouse.move(...(await point(x2, y2)), { steps: 9 })
    await mouse.up()
  }
  async function edit(run) {
    const revision = read(root).draftRevision
    const [res] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/action') && r.request().method() === 'POST'),
      run(),
    ])
    assert.ok(res.ok(), await res.text())
    await page.waitForTimeout(100)
    assert.equal(read(root).draftRevision, revision + 1, '每个手势只应产生一次草稿修改')
  }
  const undo = () => edit(() => page.locator('button[title="撤销"]').click())
  await page.goto(url)
  await overlay.waitFor()
  await page.waitForTimeout(140)

  // Overlay switches are preview-only. Neither clicks nor the draft may change.
  const revision = read(root).draftRevision
  for (const label of ['安全框', '点击波纹', '鼠标轨迹']) {
    const toggle = page.getByRole('switch', { name: label, exact: true })
    const before = await toggle.getAttribute('aria-checked')
    await toggle.click()
    assert.notEqual(await toggle.getAttribute('aria-checked'), before)
    await toggle.click()
  }
  assert.equal(read(root).draftRevision, revision)
  await tap(230, 250)
  await button('添加拖拽').waitFor()
  await tap(220, 365, true)
  await page.locator('.float-tools').getByText('组合 2 项').waitFor()
  await edit(() => keyboard.press('Control+g'))
  const inner = scene().groups[0]
  assert.deepEqual(inner.members, ['headline', 'strap'])
  await tap(185, 88, true)
  await edit(() => keyboard.press('Control+g'))
  const outer = scene().groups[1]
  assert.deepEqual(outer.members, [inner.id, 'brand'])
  await edit(() => drag(245, 260, 280, 284))
  assert.ok(Math.abs(scene().elements[0].x - 119) < 2)
  assert.ok(Math.abs(scene().elements[4].x - 185) < 2)
  await screenshot('studio-group')
  await undo()
  assert.deepEqual(scene().elements, sample.scenes[0].elements)
  await edit(() => button('锁定').click())
  assert.equal(scene().groups[1].locked, true)
  await drag(245, 260, 280, 284)
  assert.deepEqual(scene().elements, sample.scenes[0].elements)
  await edit(() => button('解锁').click())
  await mouse.dblclick(...(await point(230, 250)))
  await page.locator('.inspector .name').filter({ hasText: inner.name }).waitFor()
  await mouse.dblclick(...(await point(230, 250)))
  await page.locator('.inspector .name').filter({ hasText: '主标题' }).waitFor()
  await keyboard.press('Escape')
  await page.locator('.inspector .name').filter({ hasText: inner.name }).waitFor()
  await keyboard.press('Escape')
  await page.locator('.inspector .name').filter({ hasText: outer.name }).waitFor()
  await edit(() => keyboard.press('Control+Shift+g'))
  assert.equal(scene().groups.length, 1)
  await button('添加拖拽').click()
  await page.locator('.drag-composer').waitFor()
  await keyboard.press('Escape')
  await page.locator('.drag-composer').waitFor({ state: 'hidden' })
  assert.equal(motion(), undefined)
  await page.locator('.float-tools').getByText('拖拽', { exact: true }).click()
  await control('新拖拽类型').selectOption('snap')
  await control('新拖拽物理效果').selectOption('elastic')
  await control('新拖拽落点对象').selectOption('crane')
  await drag(220, 264, 830, 310)
  await screenshot('studio-grip')
  await edit(() => button('添加动作').click())
  const m = motion()
  assert.equal(m.target, inner.id)
  assert.equal(m.effect, 'snap')
  assert.equal(m.physics, 'elastic')
  assert.equal(m.landing, 'crane')
  assert.ok(Math.abs(m.grip[0] - (220 - 84) / 525) < 0.01)
  assert.ok(Math.abs(m.grip[1] - (264 - 207) / 186) < 0.01)
  assert.ok(Math.abs(m.to[0] - 830) < 2)
  assert.ok(Math.abs(m.to[1] - 310) < 2)
  assert.deepEqual(
    current().cursor.motions.filter((a) => a.id !== m.id),
    sample.cursor.motions,
  )
  assert.deepEqual(current().cursor.clicks, sample.cursor.clicks)
  await control('本段手势').waitFor()
  await edit(() => drag(220, 264, 251, 283))
  assert.ok(motion().grip[0] > m.grip[0] + 0.04)
  assert.ok(motion().grip[1] > m.grip[1] + 0.08)
  await undo()
  assert.deepEqual(motion().grip, m.grip)
  await edit(() => drag(830, 310, 795, 354))
  assert.ok(Math.abs(motion().to[0] - 795) < 2)
  assert.ok(Math.abs(motion().to[1] - 354) < 2)
  await undo()
  assert.deepEqual(motion().to, m.to)
  await edit(() => control('全局手势').selectOption('auto'))
  await edit(() => control('动效强度').selectOption('lively'))
  await edit(() => control('本段手势').selectOption('fist'))
  assert.equal(motion().gesture, 'fist')
  assert.equal(current().cursor.gesture, 'auto')
  assert.equal(current().cursor.express, 'lively')
  assert.equal(
    await page.locator('.motion .gesture canvas').evaluate((c) =>
      c
        .getContext('2d')
        .getImageData(0, 0, c.width, c.height)
        .data.some((n) => n !== 0),
    ),
    true,
  )
  await edit(() => page.locator('[title="抓取中心"]').click())
  assert.deepEqual(motion().grip, [0.5, 0.5])
  await edit(() => control('拖拽类型').selectOption('throw'))
  await edit(() => control('甩出方式').selectOption('arc'))
  assert.equal(motion().landing, undefined)
  assert.equal(motion().flight, 'arc')
  await screenshot('studio-motion')
  await edit(() => control('拖拽类型').selectOption('exit'))
  await edit(() => control('画面边缘').selectOption('up'))
  assert.ok(motion().to[1] < 0)
  await edit(() => control('拖拽类型').selectOption('enter'))
  await edit(() => control('画面边缘').selectOption('down'))
  assert.ok(motion().from[1] > sample.height)
  await edit(() => control('拖拽类型').selectOption('discard'))
  await edit(() => control('落点对象').selectOption('brand-icon'))
  assert.equal(motion().landing, 'brand-icon')
  await edit(() => control('拖拽对象').selectOption('brand'))
  assert.equal(motion().target, 'brand')
  await edit(() => control('拖拽对象').selectOption(''))
  assert.equal(motion().target, undefined)
  assert.equal(motion().grip, undefined)
  await undo()
  assert.equal(motion().target, 'brand')
  assert.deepEqual(check(current()).errors, [])
  assert.deepEqual(current().cursor.clicks, sample.cursor.clicks)
  assert.deepEqual(
    current().cursor.motions.filter((a) => a.id !== m.id),
    sample.cursor.motions,
  )
  await control('当前动作').selectOption('hover')
  await page.locator('summary').filter({ hasText: '将本段移动改为拖拽' }).click()
  await edit(() => control('拖拽对象').selectOption('brand-icon'))
  const bound = current().cursor.motions[0]
  assert.equal(bound.type, 'drag')
  assert.equal(bound.target, 'brand-icon')
  assert.equal(bound.duration, sample.cursor.motions[0].duration)
  assert.equal(bound.to, 'launch')
  assert.deepEqual(current().cursor.clicks, sample.cursor.clicks)
  await undo()
  assert.deepEqual(current().cursor.motions[0], sample.cursor.motions[0])
  await page.reload()
  await overlay.waitFor()
  await button('图层').click()
  await page.locator('.layer-list').getByRole('button', { name: inner.name, exact: true }).click()
  await control('当前动作').waitFor({ state: 'hidden' })
  assert.equal(await page.locator('.inspector .name').innerText(), inner.name)
  await page.setViewportSize({ width: 780, height: 620 })
  await button('添加拖拽').click()
  const panel = page.locator('.drag-composer')
  await panel.waitFor()
  assert.equal(await page.locator('aside.right').isVisible(), false)
  assert.equal(await page.locator('aside.left').isVisible(), false)
  const rect = await panel.boundingBox()
  assert.ok(rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 780 && rect.y + rect.height <= 620)
  await screenshot('studio-narrow')
  await keyboard.press('Escape')
  await button('添加拖拽').waitFor()
  await page.setViewportSize({ width: 1366, height: 768 })
  const showcase = initProject(temp, '车票组合', join(here, 'runtime/studio.json'))
  await page.goto(server.register(showcase))
  await overlay.waitFor()
  await tap(820, 260)
  await page.locator('.inspector .name').filter({ hasText: '海边车票' }).waitFor()
  await mouse.dblclick(...(await point(820, 506)))
  await page.locator('.inspector .name').filter({ hasText: '出发与抵达' }).waitFor()
  await screenshot('studio-nested')
  assert.equal(read(showcase).draft, null)
  assert.deepEqual(errors, [])
  console.log('组合、层级、锁定、拖拽、手势、预览开关与撤销通过')
} catch (err) {
  await screenshot('studio-canvas-failure')
  if (errors.length) console.error(errors)
  if (page) console.error((await page.locator('body').innerText()).slice(-900))
  throw err
} finally {
  await browser?.close()
  server.server.closeAllConnections()
  server.server.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}

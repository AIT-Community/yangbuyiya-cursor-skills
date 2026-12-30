// Installed development dependency only. Each run owns its temp projects
// and an isolated browser profile, not the user's service or draft store.
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReviewServer } from './service.mjs'
import { initProject, here } from './project.mjs'
import { read, act, diffPaths } from './store.mjs'
import { findBrowser } from './export-media.mjs'

const temp = mkdtempSync(join(tmpdir(), 'cursor-test-'))
const svc = createReviewServer()
const cli = join(here, '../../scripts/video-review.mjs')
const artifacts = process.env.REVIEW_SCREENSHOTS
let browser
const run = (...args) =>
  JSON.parse(
    execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  )
try {
  const root = initProject(temp, '工作台样例')
  const other = initProject(temp, '工作台样例')
  assert.notEqual(root, other)
  await svc.listen()
  const url = svc.register(root),
    otherUrl = svc.register(other)
  assert.notEqual(url, otherUrl)
  browser = await chromium.launch({ executablePath: findBrowser(), headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(5500)
  const failures = []
  page.on('pageerror', (e) => failures.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) failures.push(r.status() + ' ' + r.url())
  })
  const one = (s) => page.locator(s).first()
  const hit = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const screenshot = async (name) => {
    if (artifacts) await page.screenshot({ path: join(artifacts, name + '.png') })
  }
  const wait = async (selector) => one(selector).waitFor({ state: 'visible' })
  const overlay = async () => {
    await page.waitForTimeout(90)
    return one('.overlay').boundingBox()
  }
  const point = async (x, y) => {
    const b = await overlay()
    return [Math.round(b.x + (x * b.width) / 1280), Math.round(b.y + (y * b.height) / 720)]
  }
  async function markArea() {
    const a = await point(510, 120),
      b = await point(1095, 345)
    await page.mouse.move(...a)
    await page.mouse.down()
    await page.mouse.move(...b, { steps: 6 })
    await page.mouse.up()
  }
  async function add(text) {
    await one('.composer textarea').fill(text)
    await hit('保存标注')
    await wait('.note')
  }
  async function ask(
    row,
    patch,
    summary,
    dir = root,
    claim = run('claim', dir, row.id, '--project', read(dir).id, '--batch', row.batch),
  ) {
    const video = structuredClone(claim.baseline)
    patch(video)
    const payload = {
      projectId: claim.projectId,
      batch: claim.batch,
      round: claim.round,
      attempt: claim.attempt,
      summary,
      paths: diffPaths(claim.baseline, video),
      video,
    }
    const result = join(temp, 'result.json')
    writeFileSync(result, JSON.stringify(payload))
    const item = run('result', dir, row.id, result)
    assert.equal(item.status, 'ready')
    return item
  }
  await page.goto(url)
  await wait('.frame')
  await screenshot('phase1-main')
  await page.mouse.dblclick(...(await point(215, 250)))
  await one('.right input').fill('灵感，从纸上起飞')
  await hit('应用到草稿')
  await page
    .getByText(/草稿已保存/)
    .first()
    .waitFor()
  assert.equal(read(root).version, 1)
  await one('button[title="撤销"]').click()
  await page.waitForFunction(() => document.querySelector('.right input')?.value === '让灵感起飞')
  await one('button[title="重做"]').click()
  await page.waitForFunction(() => document.querySelector('.right input')?.value === '灵感，从纸上起飞')
  await hit('标注此对象')
  await add('把主标题字号调为 90')
  await hit('添加标注')
  await markArea()
  const bar = await one('.timeline').boundingBox()
  await page.mouse.move(bar.x + bar.width * 0.13, bar.y + 35)
  await page.mouse.down()
  await page.mouse.move(bar.x + bar.width * 0.23, bar.y + 35, { steps: 6 })
  await page.mouse.up()
  await one('.composer textarea').fill('鼠标从飞鸟下方经过，保持点击时间')
  await screenshot('phase1-mark')
  await add('鼠标从飞鸟下方经过，保持点击时间')
  await hit('添加标注')
  await page.mouse.click(...(await point(220, 465)))
  await add('名牌文字改为橙子')
  await page.reload()
  await page.setViewportSize({ width: 1280, height: 800 })
  await wait('.frame')
  await one('.notes-btn').click()
  await hit('提交 3 条意见')
  await wait('.pending')
  const list = run('pending', root)
  assert.equal(list.items.length, 3)
  assert.equal(list.version, 2)
  const [heading, route, tag] = list.items
  await hit('复制本批指令')
  const copied = await one('.modal textarea').inputValue()
  assert.ok(copied.includes('$yangbuyiya-cursor-skills '))
  assert.ok(copied.includes(root) && copied.includes(list.projectId) && copied.includes(heading.batch))
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1440, height: 900 })
  assert.equal(heading.anchor.elementId, 'headline')
  assert.ok(route.anchor.rect && route.anchor.range && route.shots.crop)
  assert.equal(read(other).items.length, 0)
  assert.equal(read(other).version, 1)
  const s = read(other)
  const request = {
    prompt: '独立工程的意见',
    anchor: heading.anchor,
    shots: Object.fromEntries(
      Object.entries(heading.shots).map(([key, name]) => [
        key,
        'data:image/png;base64,' + readFileSync(join(root, name)).toString('base64'),
      ]),
    ),
  }
  const isolated = act(other, {
    type: 'submit',
    version: s.version,
    draftRevision: s.draftRevision,
    requests: [request],
  })
  assert.throws(() => run('pending', '--root', temp))
  assert.equal(isolated.items.length, 1)
  const retry = isolated.items[0].id
  const old = run('claim', other, retry)
  const fresh = run('claim', other, retry, '--retry')
  assert.notEqual(old.attempt, fresh.attempt)
  await ask(heading, (v) => (v.scenes[0].elements[0].size = 90), '标题字号调整为 90')
  await ask(route, (v) => (v.cursor.motions[1].via[0][1] = 573), '保留点击，绕开飞鸟')
  await ask(tag, (v) => (v.cursor.tag.text = '橙子'), '更新名牌文字')
  await one('.issue .ready').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.issue .ready').length === 3)
  const issue = (text) => page.locator('.issue').filter({ hasText: text }).first()
  await issue('主标题字号').locator('.note').click()
  await wait('.tools button[title="左右对比"]')
  await one('.tools button[title="左右对比"]').click()
  assert.equal(await page.locator('.frame').count(), 2)
  await hit('本段')
  await page.waitForTimeout(180)
  await one('.play').click()
  await screenshot('phase1-compare')
  await hit('接受修改')
  await wait('.accepted')
  await issue('鼠标从').locator('.note').click()
  await hit('退回修改')
  await wait('.rejected')
  await issue('名牌文字改为').locator('.note').click()
  await wait('button[title="左右对比"]')
  await one('.issue.selected .note img').waitFor()
  assert.equal(await page.locator('.right input').count(), 0)
  await page.mouse.click(...(await point(260, 210)))
  await page.getByText(/候选只读/).waitFor()
  await screenshot('phase1-review')
  async function download(asPreview) {
    await one('header .accent').click()
    if (asPreview) await page.locator('.choice').last().click()
    await one('.modal select').selectOption('json')
    const dl = page.waitForEvent('download')
    await one('.modal .accent').click()
    return JSON.parse(readFileSync(await (await dl).path(), 'utf8'))
  }
  const confirmed = await download(false)
  assert.equal(confirmed.cursor.tag.text, 'Cursor')
  assert.equal(confirmed.scenes[0].elements[0].size, 90)
  assert.equal(confirmed.scenes[0].elements[0].text, '灵感，从纸上起飞')
  assert.equal(confirmed.cursor.motions[1].via[0][1], 493)
  const draft = await download(true)
  assert.equal(draft.cursor.tag.text, '橙子')
  await hit('追加意见')
  await add('再换一种颜色')
  await hit('提交 1 条意见')
  await wait('.pending')
  const next = run('pending', root).items[0]
  assert.equal(next.id, tag.id)
  assert.equal(next.round, 2)
  assert.equal(read(root).version, 3)
  await one('button[title="版本历史"]').click()
  await page.locator('button.history').last().click()
  await wait('.frame-label')
  await hit('恢复此版本')
  await page.keyboard.press('Escape')
  await hit('返回编辑')
  assert.equal(read(root).version, 3)
  await page.goto(otherUrl)
  await wait('.frame')
  assert.match(await one('.badge').innerText(), /V1/)
  await page.mouse.click(...(await point(155, 260)))
  await one('.right input').fill('我刚刚改过')
  await hit('应用到草稿')
  await page
    .getByText(/草稿已保存/)
    .first()
    .waitFor()
  await ask(fresh, (v) => (v.scenes[0].elements[0].text = '候选标题'), '正确重试', other, fresh)
  await assert.rejects(
    ask(old, (v) => (v.scenes[0].elements[0].text = '过期标题'), '迟到结果', other, old),
    /过期/,
  )
  await one('.notes-btn').click()
  await wait('.ready')
  await issue('独立工程的意见').locator('.note').click()
  await wait('.diff .local')
  const details = await one('.diff').innerText()
  for (const word of ['让灵感起飞', '我刚刚改过', '候选标题']) assert.ok(details.includes(word))
  await screenshot('phase1-conflict')
  await hit('冲突项保留本地')
  await wait('.rejected')
  assert.equal(read(other).draft.scenes[0].elements[0].text, '我刚刚改过')
  assert.equal((await download(false)).scenes[0].elements[0].text, '让灵感起飞')
  assert.equal((await download(true)).scenes[0].elements[0].text, '我刚刚改过')
  assert.equal(read(other).version, 2)
  assert.equal(read(root).version, 3)

  // Keep one opinion pending while another adds a three-second opening.
  const source = join(temp, 'long.json')
  const sample = structuredClone(s.video)
  sample.duration = 20
  sample.scenes[2].end = 20
  writeFileSync(source, JSON.stringify(sample))
  const longer = initProject(temp, '时间定位', source)
  await page.goto(svc.register(longer))
  await wait('.frame')
  const timeline = await one('.timeline').boundingBox()
  await page.mouse.click(Math.ceil(timeline.x + timeline.width * 0.75), timeline.y + 40)
  await page.mouse.click(...(await point(610, 506)))
  await hit('标注此对象')
  await add('保留这个按钮的位置')
  await hit('添加标注')
  await add('前面加三秒')
  await hit('提交 2 条意见')
  await wait('.pending')
  const [button, prelude] = run('pending', longer).items
  assert.equal(button.anchor.time, 15)
  assert.equal(button.anchor.elementId, 'finish')
  const originalShot = readFileSync(join(longer, button.shots.original))
  await ask(
    prelude,
    (v) => {
      v.duration += 3
      for (const item of [...v.scenes, ...v.cues]) {
        item.start += 3
        item.end += 3
      }
      v.scenes.unshift({ id: 'lead', name: '片头', start: 0, end: 3, background: '#111111', elements: [] })
      for (const m of v.cursor.motions) m.start += 3
      for (const click of v.cursor.clicks) click.at += 3
    },
    '加入三秒片头',
    longer,
  )
  await wait('.ready')
  await issue('前面加三秒').locator('.note').click()
  await hit('接受修改')
  await wait('.accepted')
  await page.reload()
  await one('.notes-btn').click()
  await issue('保留这个按钮').locator('.note').click()
  await page.waitForFunction(() => document.querySelector('.time')?.textContent.includes('00:18:00'))
  assert.deepEqual(readFileSync(join(longer, button.shots.original)), originalShot)
  await one('button[title="循环播放"]').click()
  await one('select[title="播放速度"]').selectOption({ label: '2×' })
  await hit('本段')
  await page.waitForTimeout(1250)
  assert.match(await one('.time').innerText(), /00:1[78]:/)
  await one('button[title="循环播放"]').click()
  await wait('button.play[title="播放"]')
  assert.match(await one('.time').innerText(), /00:18:00/)
  await hit('添加标注')
  await markArea()
  await add('仅区域')
  await hit('添加标注')
  const timebar = await one('.timeline').boundingBox()
  await page.mouse.move(timebar.x + timebar.width * 0.31, timebar.y + 40)
  await page.mouse.down()
  await page.mouse.move(timebar.x + timebar.width * 0.44, timebar.y + 40, { steps: 4 })
  await page.mouse.up()
  await add('仅区间')
  await hit('提交 2 条意见')
  await page.waitForFunction(() => document.querySelectorAll('.issue').length === 4)
  const [, , region, timed] = read(longer).items
  assert.ok(region.anchor.rect && !region.anchor.range && !region.anchor.elementId)
  assert.ok(timed.anchor.range && !timed.anchor.rect && !timed.anchor.elementId)
  assert.deepEqual(failures, [])
  console.log(
    '通过：同名隔离、草稿与撤销、四种标注、重开、批量交接、重试与迟到、三方冲突、逐条审核、正式与预览导出、追加轮次、历史只读、片头插入后 15 秒到 18 秒重定位和本段循环。',
  )
} finally {
  await browser?.close()
  svc.server.closeAllConnections()
  svc.server.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 4 })
}

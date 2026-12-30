// 先运行 node workbench/build.mjs，再运行 node workbench/verify-route.mjs。
// 独立的无头浏览器配置，直接读 index.html。所有点击和笔画均经 CDP 输入。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const chrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium',
].find(p => p && existsSync(p));
assert.ok(chrome, '请设置 CHROME_PATH 指向 Chrome 或 Edge 可执行文件');
const profile = mkdtempSync(join(tmpdir(), 'yb-verify-route-'));
const browser = spawn(chrome, [
  '--headless=new', '--remote-debugging-pipe', '--disable-background-networking',
  '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

// 调试管道使用 NUL 分隔消息，无需监听端口或连接正在使用的浏览器。
let id = 0, buffer = '', sessionId, loaded = false;
const pending = new Map(), errors = [];
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const n = ++id;
    const timeout = setTimeout(() => reject(Error('CDP 超时 ' + method)), 10000);
    pending.set(n, msg => {
      clearTimeout(timeout);
      pending.delete(n);
      if (msg.error) reject(Error(method + ' ' + msg.error.message));
      else resolve(msg.result);
    });
    browser.stdio[3].write(JSON.stringify({ id: n, sessionId, method, params }) + '\0');
  });
}
browser.stdio[4].setEncoding('utf8').on('data', data => {
  const parts = (buffer + data).split('\0');
  buffer = parts.pop();
  for (const part of parts) {
    const msg = JSON.parse(part);
    if (msg.method === 'Page.loadEventFired') loaded = true;
    if (msg.method === 'Runtime.exceptionThrown') {
      const e = msg.params.exceptionDetails;
      errors.push(e.exception?.description || e.text);
    }
    pending.get(msg.id)?.(msg);
  }
});
const closed = new Promise(resolve => browser.once('close', () => {
  for (const cb of pending.values()) cb({ error: { message: '浏览器已退出' } });
  resolve();
}));
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  assert.deepEqual(errors, [], '工作台出现异常 ' + errors.join('\n'));
  return r.result.value;
}
async function waitFor(expression) {
  for (let i = 0; i < 100; i++) {
    if (loaded && await evaluate(expression)) return;
    await sleep(40);
  }
  assert.fail('等待超时 ' + expression);
}
async function gesture(points) {
  const mouse = (type, { x, y }, buttons) => send('Input.dispatchMouseEvent', {
    type, x, y, button: 'left', buttons, clickCount: type === 'mouseMoved' ? 0 : 1,
  });
  await mouse('mouseMoved', points[0], 0);
  await mouse('mousePressed', points[0], 1);
  for (const point of points.slice(1)) await mouse('mouseMoved', point, 1);
  await mouse('mouseReleased', points.at(-1), 0);
}
async function click(selector) {
  const point = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return null;
    el.scrollIntoView({ block: 'center' });
    const r = el.getBoundingClientRect(), x = r.left + r.width/2, y = r.top + r.height/2;
    return el.contains(document.elementFromPoint(x,y)) ? { x, y } : null;
  })()`);
  assert.ok(point, '找不到可点击的 ' + selector + '，请确认已重新构建工作台');
  await gesture([point]);
}
async function stroke(points) {
  const r = await evaluate('document.querySelector("#overlay").getBoundingClientRect().toJSON()');
  const { width, height } = await evaluate('window.__WB__.getCFG()');
  await gesture(points.map(({x,y}) => ({
    x: r.left + x * r.width / width, y: r.top + y * r.height / height,
  })));
}
const sample = () => evaluate(`(() => {
  const cfg = window.__WB__.getCFG(), m = cfg.motions[1], built = buildMotion(cfg);
  const path = built.samplePath(built.segments.find(s => s.id === m.id), 512);
  return { m, clicks: cfg.clicks, path: path.map(({x,y}) => ({x,y})) };
})()`);
const distance = (p, q) => Math.hypot(p.x-q.x, p.y-q.y);

// 从导出按钮捕获原始下载内容，验证导出的播放器也在规定时刻命中途经点。
async function checkExport() {
  return evaluate(`(async () => {
    const old = HTMLAnchorElement.prototype.click;
    let download;
    const frame = document.createElement('iframe');
    frame.hidden = true;
    try {
      HTMLAnchorElement.prototype.click = function(){download = fetch(this.href).then(r=>r.text());};
      document.querySelector('#btnExportJson').click();
      const cfg = JSON.parse(await download);
      document.querySelector('#btnExportHtml').click();
      const html = await download;
      const ready = new Promise(resolve=>frame.onload=resolve);
      frame.srcdoc = html;
      document.body.appendChild(frame);
      await ready;
      const at = cfg.motions[1].start + cfg.motions[1].via[0].at;
      const win = frame.contentWindow;
      win.setFrame(at * cfg.fps);
      const pose = win.eval('built.poseAt('+at+')');
      return { move:cfg.motions[1], x:pose.x, y:pose.y };
    } finally {
      HTMLAnchorElement.prototype.click = old;
      frame.remove();
    }
  })()`);
}

async function verifyRoute() {
  await click('#segList .seg:nth-child(2)');
  const original = await sample();
  assert.equal(original.m.id, 'm1', '需要内置演示工程的第二段动作 m1');
  const from = original.path[0], to = original.path.at(-1);
  function checkFixed({ m, clicks, path }) {
    for (const key of ['id', 'from', 'to', 'start', 'duration']) assert.deepEqual(m[key], original.m[key], key);
    assert.deepEqual(clicks, original.clicks);
    assert.ok(distance(path[0], from) < 0.01 && distance(path.at(-1), to) < 0.01, '采样起终点发生偏移');
  }

  await click('#btnAddVia');
  const added = await sample();
  checkFixed(added);
  assert.equal(added.m.motion, 'route');
  assert.equal(added.m.via.length, 1);
  const via = added.m.via[0];
  assert.ok(original.path.some(p => distance(p, via) < 4), '新增途经点没有落在原轨迹上');
  const target = { x: 550, y: 205 };
  await stroke([via, { x: 500, y: 250 }, target]);
  const moved = await sample();
  checkFixed(moved);
  assert.ok(distance(moved.m.via[0], target) < 3, '画布拖动未移动途经点');
  assert.ok(moved.path.some(p => distance(p, target) < 5), '实际轨迹没有经过拖动后的途经点');
  await click('#btnUndo');
  assert.deepEqual((await sample()).m, added.m, '一次撤销应还原整次拖动');
  await click('#btnRedo');
  assert.deepEqual((await sample()).m, moved.m, '重做未恢复途经点');
  const setArrival = value => evaluate(`(() => {
    const el = document.querySelector('.via-table input[aria-label$="到达秒数"]');
    el.value = ${value};
    el.dispatchEvent(new Event('change'));
  })()`);
  await setArrival(0.35);
  const timed = await sample();
  checkFixed(timed);
  assert.equal(timed.m.via[0].at, 0.35);
  await setArrival(2.5);
  assert.deepEqual((await sample()).m, timed.m, '非法到达时刻应回退');
  const output = await checkExport();
  assert.deepEqual(output.move, timed.m, '导出的 JSON 缺少轨迹修改');
  assert.ok(distance(output,timed.m.via[0]) < 0.001, 'HTML 导出未按时命中途经点');
  await click('[data-remove-via="0"]');
  const removed = await sample();
  checkFixed(removed);
  assert.equal(removed.m.via?.length || 0, 0);

  await click('[data-path-mode="line"]');
  const line = await sample();
  checkFixed(line);
  const deviation = ({ x, y }) => Math.abs((x-from.x)*(to.y-from.y)-(y-from.y)*(to.x-from.x)) / distance(from,to);
  assert.ok(line.path.every(p => deviation(p) < 0.01), '直线预设仍有弯曲');
  await click('[data-path-mode="arc"]');
  const arc = await sample();
  checkFixed(arc);
  assert.ok(arc.path.some(p => deviation(p) > 2), '切换回弧线未生效');
  await click('[data-path-mode="s"]');
  const s = await sample();
  checkFixed(s);
  assert.equal(s.m.path, 's');

  await click('#btnSketch');
  await stroke([from, {x:623,y:348}, {x:594,y:258}, target, {x:474,y:179}, {x:386,y:201}, to]);
  const sketch = await sample();
  checkFixed(sketch);
  assert.equal(sketch.m.motion, 'route');
  assert.ok(sketch.m.via?.length && sketch.path.some(p => p.y < 240), '手绘曲线没有转为有效途经点');
  await click('#btnPreviewMotion');
  const clock = await evaluate('document.querySelector("#clock").textContent');
  await waitFor('document.querySelector("#clock").textContent !== ' + JSON.stringify(clock));
  assert.deepEqual((await sample()).m, sketch.m, '预览改写了动作');

  loaded = false;
  await send('Page.reload');
  await waitFor('!!window.__WB__');
  assert.deepEqual((await sample()).m, sketch.m, '重新加载后未恢复手绘轨迹');
  assert.ok((await evaluate('document.title')).includes('yangbuyiya-cursor-skills'));
  await evaluate(`localStorage.setItem('yangbuyiya-cursor-workbench',localStorage.getItem('yangbuyiya-cursor-skills-workbench'));
    localStorage.removeItem('yangbuyiya-cursor-skills-workbench')`);
  loaded = false;
  await send('Page.reload');
  await waitFor('!!window.__WB__');
  assert.deepEqual((await sample()).m, sketch.m, '改名前的手绘草稿没有恢复');
  console.log('通过：加点、拖动、撤销重做、到达时间、无效输入回退、JSON 与 HTML 导出、删点、直线/弧线/S 形、手绘、预览、草稿恢复，起终点与时间保持一致。');
}

try {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: new URL('./index.html', import.meta.url).href });
  await waitFor('!!window.__WB__');
  await verifyRoute();
} finally {
  sessionId = undefined;
  if (browser.exitCode === null) await send('Browser.close').catch(() => browser.kill());
  await closed;
  if (dirname(profile) === tmpdir()) rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
}

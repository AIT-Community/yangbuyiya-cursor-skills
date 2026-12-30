// 工作台自检：用无头 Chrome 加载单文件页面，检查异常、渲染与轨迹编辑响应。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9336;
const profile = mkdtempSync(join(tmpdir(), 'yb-wb-'));
const browser = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-sandbox',
  '--hide-scrollbars', '--disable-dev-shm-usage', `--remote-debugging-port=${port}`,
  `--user-data-dir=${profile}`, '--window-size=1600,1000',
  pathToFileURL(join(root, 'index.html')).href], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getWs() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(150);
  }
  throw Error('CDP 未就绪');
}
let ws;
try {
  ws = new WebSocket(await getWs());
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const errors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text + ' ' + (m.params.exceptionDetails.exception?.description || ''));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    if (m.id && pending.has(m.id)) { const { res, rej } = pending.get(m.id); pending.delete(m.id); m.error ? rej(Error(m.error.message)) : res(m.result); }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params }));
  });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    const r = await send('Runtime.evaluate', { expression: '!!window.__WB__', returnByValue: true });
    if (r.result.value) { ready = true; break; }
    await sleep(150);
  }
  if (!ready) { console.log('boot errors:', errors.slice(0, 8)); throw Error('workbench 未初始化'); }
  const evalJs = async expression => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
    return r.result.value;
  };
  const info = await evalJs(`(() => {
    const w = window.__WB__; const c = w.getCFG();
    return { name: c.name, motions: c.motions.length, cues: c.cues.length,
             segs: document.querySelectorAll('.seg').length,
             issues: document.querySelectorAll('#tab-issues .issue').length,
             status: document.querySelector('#stMotion').textContent };
  })()`);
  console.log('workbench:', JSON.stringify(info));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(root, '_verify.png'), Buffer.from(shot.data, 'base64'));
  const edited = await evalJs(`(() => {
    const w = window.__WB__, c = w.getCFG();
    const before = c.motions.find(m => m.id === 'm1').arc;
    c.motions.find(m => m.id === 'm1').arc = 0.45;
    w.setCFG(c); w.seek(2.25);
    return { before, after: w.getCFG().motions.find(m => m.id === 'm1').arc, status: document.querySelector('#stMotion').textContent };
  })()`);
  console.log('edit:', JSON.stringify(edited));
  console.log('errors:', errors.length, errors.slice(0, 5));
  if (errors.length) process.exitCode = 1;
} catch (e) {
  console.error(e); process.exitCode = 1;
} finally {
  ws?.close(); browser.kill();
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}

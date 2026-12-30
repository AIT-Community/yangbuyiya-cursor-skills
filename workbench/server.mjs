// 本地工作台服务：托管工作台、渲染 MP4、重配音、保存工程。
// 运行：node server.mjs  （仅监听 127.0.0.1:4731）
import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const exportsDir = join(root, 'exports');
mkdirSync(exportsDir, { recursive: true });
const PORT = 4731;
const CHROME = findChrome();
const FFMPEG = findFfmpeg();

function findChrome() {
  const candidates = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  ];
  return candidates.find(p => existsSync(p)) || 'chrome';
}
function findFfmpeg() {
  const known = 'C:/Users/labway/AppData/Local/Microsoft/WinGet/Packages/Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe/ffmpeg-9.0.2-full_build/bin/ffmpeg';
  if (existsSync(known)) return known;
  try { return execFileSync('where', ['ffmpeg'], { encoding: 'utf8' }).trim().split(/\r?\n/)[0]; } catch {}
  return 'ffmpeg';
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}
async function body(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}
function safeName(s) {
  return (s || 'video').replace(/[^\w\u4e00-\u9fa5-]+/g, '_').slice(0, 48);
}

function buildVideoHtml(cfg) {
  const runtime = readFileSync(join(root, 'runtime.bundle.js'), 'utf8');
  const scene = readFileSync(join(root, 'scene.js'), 'utf8');
  const motion = readFileSync(join(root, 'motion.js'), 'utf8');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${cfg.name || 'video'}</title>
<style>html,body{margin:0;width:${cfg.width}px;height:${cfg.height}px;overflow:hidden;background:#080d18}canvas{display:block}</style></head>
<body><canvas id="stage" width="${cfg.width}" height="${cfg.height}"></canvas><script>
${runtime}
${scene}
${motion}
const CFG=${JSON.stringify(cfg)};
const built=buildMotion(CFG);
const scene=createScene(document.getElementById('stage').getContext('2d'),CFG);
window.setFrame=f=>scene.render(f/CFG.fps,built,{});
window.__READY=true; window.setFrame(0);
<\/script></body></html>`;
}

async function renderMp4(cfg, audioPath, outPath) {
  const W = cfg.width || 1280, H = cfg.height || 720;
  const fps = cfg.fps || 24, frames = Math.ceil((cfg.duration || 50) * fps);
  const htmlPath = join(exportsDir, '_render.html');
  writeFileSync(htmlPath, buildVideoHtml(cfg), 'utf8');
  const profile = mkdtempSync(join(tmpdir(), 'yb-wb-cdp-'));
  const port = 9341 + (Date.now() % 40);
  const browser = spawn(CHROME, ['--headless=new', '--disable-gpu', '--no-sandbox',
    '--hide-scrollbars', '--disable-dev-shm-usage', '--mute-audio', '--force-device-scale-factor=1',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--window-size=${W},${H}`, 'file:///' + htmlPath.replace(/\\/g, '/')], { stdio: 'ignore' });
  let ws;
  const ffArgs = ['-y', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'png', '-i', 'pipe:0'];
  if (audioPath && existsSync(audioPath)) ffArgs.push('-i', audioPath);
  else ffArgs.push('-f', 'lavfi', '-t', String(cfg.duration || 50), '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  ffArgs.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-shortest', outPath);
  const ff = spawn(FFMPEG, ffArgs, { stdio: ['pipe', 'inherit', 'inherit'] });
  try {
    let url;
    for (let i = 0; i < 80; i++) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
        const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
        if (page) { url = page.webSocketDebuggerUrl; break; }
      } catch {}
      await sleep(150);
    }
    if (!url) throw Error('浏览器未就绪');
    ws = new WebSocket(url);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0; const pending = new Map();
    ws.onmessage = ev => {
      const m = JSON.parse(ev.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id); pending.delete(m.id);
        m.error ? rej(Error(m.error.message)) : res(m.result);
      }
    };
    const send = (method, params = {}) => new Promise((res, rej) => {
      const n = ++id; pending.set(n, { res, rej }); ws.send(JSON.stringify({ id: n, method, params }));
    });
    await send('Page.enable'); await send('Runtime.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    for (let i = 0; i < 60; i++) {
      const r = await send('Runtime.evaluate', { expression: 'window.__READY === true', returnByValue: true });
      if (r.result.value) break;
      await sleep(150);
    }
    for (let f = 0; f < frames; f++) {
      await send('Runtime.evaluate', { expression: `window.setFrame(${f})` });
      const shot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      const buf = Buffer.from(shot.data, 'base64');
      if (!ff.stdin.write(buf)) await new Promise(r => ff.stdin.once('drain', r));
      if (f % 240 === 0) console.log('render', f, '/', frames);
    }
    ff.stdin.end();
    await new Promise((res, rej) => ff.on('close', code => code === 0 ? res() : rej(Error('ffmpeg ' + code))));
  } catch (e) {
    ff.kill(); throw e;
  } finally {
    ws?.close(); browser.kill();
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  }
}

async function generateTts(text, voice, rate) {
  const dir = mkdtempSync(join(tmpdir(), 'yb-wb-tts-'));
  const txtPath = join(dir, 'narration.txt');
  const tmpMp3 = join(dir, 'narration.mp3');
  const mp3Path = join(exportsDir, 'narration.mp3');
  writeFileSync(txtPath, text, 'utf8');
  const py = `import asyncio, json, edge_tts
from pathlib import Path
TEXT = Path(${JSON.stringify(txtPath)}).read_text(encoding='utf-8').strip()
async def main():
    comm = edge_tts.Communicate(TEXT, ${JSON.stringify(voice)}, rate=${JSON.stringify(rate)}, boundary='WordBoundary')
    sub = edge_tts.SubMaker()
    with open(${JSON.stringify(tmpMp3)}, 'wb') as f:
        async for chunk in comm.stream():
            if chunk['type'] == 'audio': f.write(chunk['data'])
            elif chunk['type'] == 'WordBoundary': sub.feed(chunk)
    words = [{'t': c.start.total_seconds(), 'end': c.end.total_seconds(), 'text': c.content} for c in sub.cues]
    Path(${JSON.stringify(join(dir, 'words.json'))}).write_text(json.dumps(words, ensure_ascii=False), encoding='utf-8')
asyncio.run(main())
`;
  const pyPath = join(dir, 'tts.py');
  writeFileSync(pyPath, py, 'utf8');
  try {
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
      try { execFileSync('python', [pyPath], { stdio: 'pipe' }); lastErr = null; break; }
      catch (e) { lastErr = e; console.log('tts retry', attempt + 1); }
    }
    if (lastErr) throw Error('edge-tts 连接失败，请稍后重试');
    const words = JSON.parse(readFileSync(join(dir, 'words.json'), 'utf8'));
    writeFileSync(mp3Path, readFileSync(tmpMp3));
    const cues = []; let buf = '', start = null;
    for (const w of words) {
      if (start === null) start = w.t;
      buf += w.text;
      if ('。；，：'.includes(w.text.slice(-1)) || buf.length >= 15) {
        cues.push({ start: Number(start.toFixed(2)), end: Number(w.end.toFixed(2)), text: buf });
        buf = ''; start = null;
      }
    }
    if (buf) cues.push({ start: Number(start.toFixed(2)), end: Number(words.at(-1).end.toFixed(2)), text: buf });
    return { audio: 'exports/narration.mp3', cues };
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

createServer(async (req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${PORT}`);
  try {
    if (u.pathname === '/api/ping') return sendJson(res, 200, { ok: true, ffmpeg: 'ready', chrome: basename(CHROME) });
    if (u.pathname === '/' || u.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(readFileSync(join(root, 'index.html')));
    }
    if (u.pathname.startsWith('/exports/')) {
      const name = basename(u.pathname);
      const p = join(exportsDir, name);
      if (!existsSync(p)) return sendJson(res, 404, { error: 'not found' });
      const types = { '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.srt': 'text/plain', '.json': 'application/json' };
      res.writeHead(200, { 'Content-Type': types[extname(name)] || 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${encodeURIComponent(name)}"` });
      return res.end(readFileSync(p));
    }
    if (u.pathname === '/api/save' && req.method === 'POST') {
      const cfg = JSON.parse(await body(req));
      writeFileSync(join(root, 'project.json'), JSON.stringify(cfg, null, 2), 'utf8');
      return sendJson(res, 200, { ok: true, file: 'project.json' });
    }
    if (u.pathname === '/api/tts' && req.method === 'POST') {
      const o = JSON.parse(await body(req));
      const result = await generateTts(o.text || '', o.voice || 'zh-CN-YunxiNeural', o.rate || '+5%');
      return sendJson(res, 200, result);
    }
    if (u.pathname === '/api/render' && req.method === 'POST') {
      const o = JSON.parse(await body(req));
      const cfg = o.cfg || o;
      const audio = o.audio ? join(exportsDir, basename(o.audio)) : join(exportsDir, 'narration.mp3');
      const name = safeName(cfg.name) + '-' + Date.now().toString(36).slice(-4) + '.mp4';
      const out = join(exportsDir, name);
      await renderMp4(cfg, audio, out);
      return sendJson(res, 200, { ok: true, file: 'exports/' + name });
    }
    sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    console.error(e);
    sendJson(res, 500, { error: e.message });
  }
}).listen(PORT, '127.0.0.1');
console.log('workbench server: http://127.0.0.1:' + PORT);
console.log('chrome:', CHROME, '| ffmpeg:', FFMPEG);

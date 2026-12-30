// 每次导出使用独立浏览器调试管道。只截取成片画布，不截取 HTML 播放器控件。
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';

export function findBrowser() {
  return [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].find(file => file && existsSync(file));
}

const inputFormats = 'mp3,wav,mov,ogg,aac,flac,matroska,webm';
export const mediaInput = path => ['-protocol_whitelist', 'file', '-format_whitelist', inputFormats, '-i', path];

export function probe(file) {
  try {
    return JSON.parse(execFileSync(ffprobe, [
      '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', inputFormats,
      '-show_entries', 'stream=codec_type,width,height,nb_frames,duration,avg_frame_rate,sample_rate,channels:format=duration',
      '-of', 'json', file,
    ], { encoding: 'utf8', windowsHide: true, stdio: 'pipe', timeout: 15000 }));
  } catch (error) {
    if (error.code === 'ENOENT') throw Error('未找到 FFprobe，请检查 FFPROBE_PATH');
    throw Error('无法检查媒体，请核对文件是否完整和 FFprobe 是否可用');
  }
}

export function convert(args, input, purpose = '转换交付素材') {
  try {
    return execFileSync(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', ...args], {
      input, windowsHide: true, stdio: 'pipe', timeout: 120000, maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw Error('请安装 FFmpeg 或设置 FFMPEG_PATH');
    throw Error(purpose + '失败，请检查媒体格式、时长和 FFmpeg');
  }
}

// 与 verify-route.mjs 相同的 NUL 分隔调试协议，避免不同工程并发时端口冲突。
export async function withCanvas(dir, html, consume, clips = []) {
  const chrome = findBrowser();
  if (!chrome) throw Error('未找到 Chrome 或 Edge，请设置 CHROME_PATH');
  const page = join(dir, 'frame.html');
  writeFileSync(page, html);
  const browser = spawn(chrome, [
    '--headless=new', '--remote-debugging-pipe', '--disable-background-networking',
    '--no-first-run', '--no-default-browser-check', '--mute-audio',
    '--user-data-dir=' + join(dir, 'profile'), 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

  let id = 0, buffer = '', sessionId, failure;
  const pending = new Map();
  function fail(error) {
    failure = error;
    for (const done of pending.values()) done({ error });
  }
  browser.on('error', fail);
  browser.stdio[3].on('error', fail);
  browser.stdio[4].on('error', fail).setEncoding('utf8').on('data', chunk => {
    const packets = (buffer + chunk).split('\0');
    buffer = packets.pop();
    for (const packet of packets) {
      const msg = JSON.parse(packet);
      if (msg.method === 'Runtime.exceptionThrown') {
        const details = msg.params.exceptionDetails;
        fail(Error(details.exception?.description || details.text));
      }
      pending.get(msg.id)?.(msg);
    }
  });
  const closed = new Promise(resolve => browser.once('close', () => {
    fail(Error('渲染浏览器已退出'));
    resolve();
  }));
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      const n = ++id;
      const timer = setTimeout(() => fail(Error('渲染超时 ' + method)), 15000);
      pending.set(n, msg => {
        clearTimeout(timer);
        pending.delete(n);
        if (msg.error) reject(Error(method + ' ' + msg.error.message));
        else resolve(msg.result);
      });
      browser.stdio[3].write(JSON.stringify({ id: n, sessionId, method, params }) + '\0');
    });
  }
  async function evaluate(expression, userGesture = false) {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture });
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }));
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Network.setBlockedURLs', { urls: ['http://*', 'https://*'] });
    const nav = await send('Page.navigate', { url: pathToFileURL(page).href });
    if (nav.errorText) throw Error('无法打开离线播放器 ' + nav.errorText);
    for (let i = 0; ; i++) {
      if (await evaluate('window.__READY === true')) break;
      if (i > 300) throw Error('播放器未完成加载，请检查素材');
      await sleep(50);
    }
    await consume(async frame => {
      const pixels = [];
      for (const clip of clips) {
        if(frame < clip.head || frame >= clip.tail) continue;
        const file = clip.frames[Math.max(0,Math.min(clip.frames.length-1,frame - clip.first))];
        if (!file) continue;
        if (!/^clip-\d+-\d+\.png$/.test(file)) throw Error('临时帧引用无效');
        const bytes = readFileSync(join(dir, file));
        pixels.push([clip.id, 'data:image/png;base64,' + bytes.toString('base64')]);
      }
      const args = JSON.stringify(pixels.length ? pixels : null);
      const data = await evaluate('Promise.resolve(window.setFrame(' + frame + ',' + args +
        ')).then(() => document.querySelector("canvas").toDataURL("image/png"))');
      if (!data?.startsWith('data:image/png;base64,')) throw Error('无法读取成片画布');
      return Buffer.from(data.slice(22), 'base64');
    }, evaluate);
  } finally {
    sessionId = undefined;
    if (browser.exitCode === null) await send('Browser.close').catch(() => browser.kill());
    const timer = setTimeout(() => browser.kill(), 3000);
    await closed;
    clearTimeout(timer);
  }
}

// 在真实播放器里逐处验证图片。只给当前引用传黑白测试图，其余图片由播放器
// 绘制不透明占位。两次整块色值都保留，才说明该帧从边到边没有被上层覆盖。
function coveredPicture() {
  const { video } = JSON.parse(document.getElementById('content').textContent);
  const ctx = new OffscreenCanvas(video.width, video.height).getContext('2d', { willReadFrequently: true });
  const tile = new OffscreenCanvas(1, 1);
  const paint = tile.getContext('2d');
  const token = Symbol();
  const pictures = Object.create(null);
  pictures[token] = tile;
  function visible(item, frame) {
    const x = Math.floor(item.x), y = Math.floor(item.y);
    const w = Math.ceil(item.x + item.w) - x, h = Math.ceil(item.y + item.h) - y;
    for (const shade of [0, 255]) {
      paint.fillStyle = shade ? '#fff' : '#000';
      paint.fillRect(0, 0, 1, 1);
      ctx.clearRect(0, 0, video.width, video.height);
      window.ReviewPlayer.draw(ctx, video, frame / video.fps, pictures);
      const { data } = ctx.getImageData(x, y, w, h);
      for (let i = 0; i < data.length; i += 4)
        if (data[i] !== shade || data[i + 3] !== 255) return false;
    }
    return true;
  }
  for (const scene of video.scenes) {
    for (const item of scene.elements) {
      if (item.type !== 'image') continue;
      const first = Math.ceil((item.start ?? scene.start) * video.fps);
      const last = Math.ceil((item.end ?? scene.end) * video.fps) - 1;
      // 同一张静态图至少要有一个播放帧完整可见。取不到证据时保守拦截。
      const frames = new Set([first, Math.floor((first + last) / 2), last]);
      for (const source of [scene.camera, item]) {
        for (const keys of Object.values(source?.keyframes ?? {}))
          for (const key of keys) frames.add(Math.min(last, Math.max(first, Math.ceil(key.time * video.fps))));
      }
      const asset = item.asset;
      item.asset = token;
      const ok = [...frames].some(frame => {
        const state = window.ReviewPlayer.frame?.(video, frame / video.fps);
        const el = state ? state.scene?.elements.find(e => e.id === item.id) : item;
        return el && !el.angle && el.w >= 1 && el.h >= 1 && el.x >= 0 && el.y >= 0 &&
          el.x + el.w <= video.width && el.y + el.h <= video.height && visible(el, frame);
      });
      item.asset = asset;
      if (!ok) return { scene: scene.id, id: item.id, asset };
    }
  }
  return null;
}

export async function checkPictureLayers(dir, html) {
  await withCanvas(dir, html, async (_, evaluate) => {
    const covered = await evaluate('(' + coveredPicture.toString() + ')()');
    if (covered === null) return;
    if (!covered?.asset) throw Error('无法验证图片遮挡，请检查渲染浏览器');
    throw Error('分镜 ' + covered.scene + ' 中的图片 ' + covered.asset + '（' + covered.id +
      '）可能被遮挡，无法确认整图可见。请先固化遮挡再导出 HTML，或核对合成画面后导出 MP4');
  });
}

async function encode(video, output, audio, capture, onProgress) {
  const frames = Math.ceil(video.duration * video.fps);
  const args = ['-nostdin', '-v', 'error', '-f', 'image2pipe', '-framerate', String(video.fps),
    '-vcodec', 'png', '-i', 'pipe:0'];
  if (audio) args.push('-i', audio, '-af', 'apad');
  else args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  args.push('-t', String(frames / video.fps), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', output);
  const encoder = spawn(ffmpeg, args, { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
  let errors = '';
  encoder.stderr.setEncoding('utf8').on('data', chunk => { errors = (errors + chunk).slice(-1500); });
  const closed = new Promise(resolve => {
    encoder.on('error', error => { errors = error.code === 'ENOENT' ? '请安装 FFmpeg 或设置 FFMPEG_PATH' : error.message; });
    encoder.once('close', resolve);
  });
  async function* input() {
    let last = 20;
    for (let n = 0; n < frames; n++) {
      yield await capture(n);
      const percent = 20 + Math.floor(70 * (n + 1) / frames);
      if (percent !== last) onProgress?.(percent, '已渲染 ' + (n + 1) + ' / ' + frames + ' 帧');
      last = percent;
    }
  }
  try {
    await pipeline(input(), encoder.stdin);
    if (await closed !== 0) throw Error('进程异常退出');
  } catch (error) {
    encoder.kill();
    await closed;
    throw Error('MP4 编码失败，' + (errors || error.message));
  }
  onProgress?.(94, '正在检查画面和音轨');
  const info = probe(output);
  const track = info.streams.find(s => s.codec_type === 'video');
  const voice = info.streams.find(s => s.codec_type === 'audio');
  if (track?.width !== video.width || track.height !== video.height || Number(track.nb_frames) !== frames)
    throw Error('MP4 画幅或帧数与工程不一致');
  const [num, den] = track.avg_frame_rate.split('/').map(Number);
  const seconds = frames / video.fps;
  if (!(Math.abs(num / den - video.fps) < 1e-4 && Math.abs(Number(track.duration) - seconds) < .001))
    throw Error('MP4 帧率或时长与工程不一致');
  if (!(Math.abs(Number(voice?.duration) - seconds) < .03)) throw Error('MP4 音轨缺失或时长不符');
  convert([...mediaInput(output), '-map', '0:v:0', '-map', '0:a:0', '-f', 'null', '-'], undefined, 'MP4 完整解码');
}

export async function renderMedia(dir, output, html, video, format, time, audio, onProgress, clips) {
  if (format === 'mp4' && (video.width % 2 || video.height % 2))
    throw Error('MP4 编码需要偶数画幅尺寸');
  const last = Math.ceil(video.duration * video.fps) - 1;
  const frame = Math.min(last, Math.max(0, Math.floor(time * video.fps + 1e-8)));
  await withCanvas(dir, html, async capture => {
    if (format === 'png') writeFileSync(output, await capture(frame));
    else await encode(video, output, audio, capture, onProgress);
  }, clips);
}

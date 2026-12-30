// 这段函数随交付物内嵌。所有视频内容从 JSON 数据节点读取，不插入脚本源码。
async function player() {
  const get = id => document.getElementById(id);
  const { video, pictures, audio, clips = [], composites = {}, sceneOnly = false } = JSON.parse(get('content').textContent);
  const canvas = get('stage');
  const ctx = canvas.getContext('2d');
  canvas.width = video.width;
  canvas.height = video.height;
  const images = Object.create(null);
  async function decode(uri) {
    const image = new Image();
    image.src = uri;
    await image.decode();
    return image;
  }
  await Promise.all(Object.entries(pictures).map(async ([id, uri]) => {
    images[id] = await decode(uri);
  }));
  // 仅保留播放头附近的解码帧。同一素材在多个片段中的入点和遮挡可能不同。
  const ready = new Map();
  for (const clip of clips) {
    clip.cache = new Map();
    images[clip.asset] = el => ready.get(el.id);
  }
  async function loadFrame(frame) {
    await Promise.all(clips.map(async clip => {
      if(frame < clip.head || frame>=clip.tail || !clip.frames.length)return;
      const index = Math.max(0,Math.min(clip.frames.length-1,frame - clip.first));
      for (const n of clip.cache.keys()) if (n < index - 1 || n > index + 3) clip.cache.delete(n);
      if (index < 0 || index >= clip.frames.length) return;
      for (let n = index; n <= index + 3 && n < clip.frames.length; n++) {
        if (clip.frames[n] && !clip.cache.has(n)) clip.cache.set(n, decode(clip.frames[n]));
      }
      if (!clip.cache.has(index)) throw Error('合成帧缺失');
      const image = await clip.cache.get(index);
      if (frame === requested) ready.set(clip.id, image);
    }));
  }
  const baked = new Map();
  async function loadComposite(frame) {
    for (const n of baked.keys()) if (n < frame - 1 || n > frame + 3) baked.delete(n);
    for (let n = frame; n <= frame + 3; n++) {
      if (composites[n] && !baked.has(n)) baked.set(n, decode(composites[n]));
    }
    return baked.get(frame);
  }
  const voice = audio ? get('voice') : null;
  if (voice) {
    await new Promise((resolve, reject) => {
      voice.onloadedmetadata = resolve;
      voice.onerror = () => reject(Error('音频无法解码'));
      voice.src = audio;
    });
  }
  const { duration, fps } = video;
  const last = Math.ceil(duration * fps) - 1;
  const play = get('play'), seek = get('seek'), clock = get('clock');
  const playLabel = () => voice ? (voice.volume ? '有声播放' : '播放 · 静音') : '播放';
  const stamp = t => [Math.floor(t / 60), Math.floor(t % 60)].map(n => String(n).padStart(2, '0')).join(':');
  let time = 0, raf = 0, previous = 0, speed = 1, painted = -1, requested = -1;
  let captions = true;
  async function show(t) {
    time = Math.max(0, Math.min(duration, t));
    const frame = Math.min(last, Math.floor(time * fps + 1e-8));
    requested = frame;
    if (painted !== frame) {
      const composite = composites[frame] ? await loadComposite(frame) : undefined;
      if (!composite && clips.length) await loadFrame(frame);
      if (requested !== frame) return;
      window.ReviewPlayer.draw(ctx, video, frame / fps, images, captions, composite, sceneOnly);
      painted = frame;
    }
    seek.value = time;
    clock.textContent = stamp(time) + ' / ' + stamp(duration) + ' · 第 ' + frame + ' 帧';
    get('prev').disabled = frame <= 0;
    get('next').disabled = frame >= last;
  }
  function pause() {
    cancelAnimationFrame(raf);
    raf = 0;
    play.textContent = playLabel();
    voice?.pause();
  }
  function failed() {
    pause();
    clock.textContent = '音频或画面无法播放';
  }
  async function tick(now) {
    const fromAudio = voice && !voice.ended && time < voice.duration;
    const active = raf;
    await show(fromAudio ? voice.currentTime : time + (now - previous) * speed / 1000);
    if (active !== raf) return;
    previous = now;
    if (time < duration) raf = requestAnimationFrame(advance);
    else pause();
  }
  const advance = now => tick(now).catch(failed);
  function jump(t) {
    const painted = show(t);
    previous = performance.now();
    if (voice) {
      voice.currentTime = time;
      if (raf && voice.paused && time < voice.duration) voice.play().catch(failed);
    }
    return painted;
  }
  play.onclick = canvas.onclick = () => {
    if (raf) return pause();
    if (time >= duration) jump(0);
    previous = performance.now();
    if (voice && time < voice.duration) voice.play().catch(error => {
      if (error.name !== 'AbortError') failed();
    });
    play.textContent = '暂停';
    raf = requestAnimationFrame(advance);
  };
  seek.max = duration;
  seek.step = 1 / fps;
  seek.oninput = () => jump(Number(seek.value)).catch(failed);
  const volume = get('volume');
  volume.disabled = !voice;
  volume.oninput = () => {
    if (voice) voice.volume = Number(volume.value);
    if (!raf) play.textContent = playLabel();
  };
  const cc = get('captions');
  cc.disabled = !video.cues?.length;
  cc.onclick = () => {
    captions = !captions;
    cc.setAttribute('aria-pressed', String(captions));
    painted = -1;
    show(time).catch(failed);
  };
  get('speed').onchange = event => {
    speed = Number(event.target.value);
    if (voice) voice.playbackRate = speed;
  };
  get('full').disabled = !document.fullscreenEnabled;
  get('full').onclick = () => document.fullscreenElement
    ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.onfullscreenchange = () => { get('full').textContent = document.fullscreenElement ? '退出全屏' : '全屏'; };
  window.setFrame = async (frame, pixels) => {
    pause();
    if (pixels) {
      await Promise.all(pixels.map(async ([id, uri]) => ready.set(id, await decode(uri))));
      painted = -1;
    }
    return jump(Math.min(last, Math.max(0, Math.trunc(frame))) / fps);
  };
  get('prev').onclick = () => window.setFrame(requested - 1).catch(failed);
  get('next').onclick = () => window.setFrame(requested + 1).catch(failed);
  await show(0);
  play.textContent = playLabel();
  play.disabled = false;
  window.__READY = true;
}

export function videoPage(runtime, data, title) {
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  return [
    '<!doctype html><html lang="zh-CN"><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; img-src data:; media-src data:; base-uri \'none\'">',
    '<title>' + title + '</title>',
    '<style>',
    '*{box-sizing:border-box}body{margin:0;background:#111;color:white;display:grid;height:100dvh;grid-template-columns:minmax(0,1fr);grid-template-rows:minmax(0,1fr) auto;font:14px system-ui}',
    'canvas{display:block;width:100%;height:100%;min-width:0;min-height:0;object-fit:contain;cursor:pointer}',
    'footer{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:12px;background:#191919;font-variant-numeric:tabular-nums}',
    'input{min-width:32px;accent-color:#fc7741}#seek{flex:1 1 120px}#volume{width:80px}label{display:flex;align-items:center;gap:4px}',
    'button,select{cursor:pointer;color:inherit;background:#303030;padding:.5em .7em;border:0;border-radius:6px}button[aria-pressed=true]{color:#ffad88}',
    'button:disabled{opacity:.5;cursor:default}button:enabled:hover{background:#494949}@media(max-width:820px){footer{gap:6px;padding:8px;font-size:12px;justify-content:center}#seek{order:-1;flex-basis:100%}}',
    '</style><canvas id="stage"></canvas><audio id="voice" hidden></audio><footer>',
    '<button id="play" disabled>播放</button><button id="prev">上一帧</button><button id="next">下一帧</button>',
    '<input id="seek" type="range" min="0" value="0" aria-label="播放进度">',
    '<span id="clock"></span><select id="speed" aria-label="倍速"><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="1.5">1.5×</option><option value="2">2×</option></select>',
    '<label>音量<input id="volume" type="range" min="0" max="1" step=".01" value="1"></label>',
    '<button id="captions" aria-pressed="true">字幕</button><button id="full">全屏</button></footer>',
    '<script id="content" type="application/json">' + json + '</script>',
    ...runtime.map(source => '<script>' + source.replace(/<\/script/gi, '<\\/script') + '\n</script>'),
    '<script>(' + player.toString() + ')().catch(error=>{document.getElementById("clock").textContent="载入失败，请检查媒体文件";throw error});</script></html>',
  ].join('\n');
}

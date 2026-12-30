import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import * as cursorAPI from '../assets/cursor/index.js';
import { initProject, checksum } from '../workbench/review/project.mjs';
import { exportVideo } from '../workbench/review/export.mjs';
import { findBrowser, probe, withCanvas } from '../workbench/review/export-media.mjs';

const options = { format: 'html', name: '交付验证', version: 1 };
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const run = (args, input) => execFileSync(ffmpeg, ['-v', 'error', '-xerror', ...args], {
  input, windowsHide: true, stdio: 'pipe', timeout: 30000, maxBuffer: 32 * 1024 * 1024,
});
function available(command) {
  try {
    execFileSync(command, ['-version'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    return true;
  } catch { return false; }
}
const media = available(ffmpeg) && available(process.env.FFPROBE_PATH || 'ffprobe');
const browser = findBrowser();
const integration = { skip: !media || !browser, timeout: 120000 };

function fixture(t, duration = 2) {
  const temp = mkdtempSync(join(tmpdir(), 'review-media-'));
  t.after(() => {
    if (dirname(temp) === tmpdir()) rmSync(temp, { force: true, recursive: true, maxRetries: 5 });
  });
  const root = initProject(temp, '测试');
  const scene = { id: 'scene', start: 0, end: duration, elements: [] };
  const video = { width: 320, height: 180, fps: 24, duration, scenes: [scene], cues: [], required: [], assets: [] };
  function mediaAsset(id, file, type, args, length) {
    const path = 'assets/' + file;
    run(['-f', 'lavfi', ...args, join(root, path)]);
    const sha256 = checksum(readFileSync(join(root, path)));
    video.assets.push({ id, type, path, duration: length, sha256 });
    return id;
  }
  return { root, video, scene, mediaAsset };
}
function content(file) {
  const html = readFileSync(file, 'utf8');
  return JSON.parse(html.match(/<script id="content" type="application\/json">(.*?)<\/script>/s)[1]);
}
const fromData = uri => Buffer.from(uri.split(',')[1], 'base64');
const pcm = args => [...args, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', 'pipe:1'];
function firstSound(samples) {
  for (let i = 0; i < samples.length; i += 2) if (Math.abs(samples.readInt16LE(i)) > 100) return i / 2;
  throw Error('未检测到声音');
}

function buttonExample(video) {
  video.scenes[0].elements.push({
    id: 'go', type: 'button', x: 30, y: 55, w: 100, h: 48, radius: 6, text: '按钮', anchor: [.8, .5],
    start: .2, end: 1.9, keyframes: { x: [{ time: .2, value: 30, fixed: true }, { time: 1.8, value: 190 }] },
  });
  video.cursor = {
    id: 'pointer', size: 32, ripple: true, motions: [
      { id: 'move', start: .1, duration: 1, from: [0, 30], to: 'go', via: [{ x: 60, y: 80, at: .5 }] },
    ], clicks: [{ id: 'hit', at: 1.2, target: 'go', soundOffset: .025, ripple: true }],
  };
  video.cues.push({ id: 'line', start: .5, end: 1.75, text: '已手改字幕', manual: true });
}

test('动画关键帧、可见区间、名牌、轨迹和字幕保留，播放器排除工程内部记录', async t => {
  const { root, video, scene } = fixture(t);
  buttonExample(video);
  video.cursor.tag = { id: 'author', text: 'Cursor', start: .1, end: 1.9 };
  video.cursor.motions[0].bends = [{ at: .3, from: 0, to: .5, dx: 0, dy: -5 }];
  video.narration = { voice: 'zh-CN-XiaoxiaoNeural', rate: '+0%', lines: [{ id: 'line', text: '原始旁白' }] };
  scene.camera = { x: 1, y: 2, zoom: 1, keyframes: { zoom: [{ time: 0, value: 1 }, { time: 2, value: 1.1 }] } };
  const expected = structuredClone(video);
  scene.camera.keyframes.zoom[1].notes = '私有标注';
  scene.elements[0].keyframes.x[0].prompt = '私有标注';
  video.cursor.motions[0].via[0].notes = '私有标注';
  const json = await exportVideo(root, video, { ...options, format: 'json' });
  assert.deepEqual(JSON.parse(readFileSync(json, 'utf8')), expected);
  const file = await exportVideo(root, video, options);
  const packed = content(file).video;
  assert.deepEqual(packed.scenes, expected.scenes);
  assert.deepEqual(packed.cursor, expected.cursor);
  assert.equal(packed.cues[0].text, '已手改字幕');
  assert.doesNotMatch(readFileSync(file, 'utf8'), /私有标注|原始旁白|XiaoxiaoNeural/);
});

test('裁剪起止和入点精确到音频采样，原件保持不变，超出源时长时拒绝', { skip: !media }, async t => {
  const { root, video, mediaAsset } = fixture(t);
  video.audio = mediaAsset('voice', '解说.wav', 'audio', ['-i', 'sine=r=48000:f=330:d=3'], 3);
  video.audioClip = { start: .25, end: .75, inPoint: 1.25 };
  const original = readFileSync(join(root, video.assets[0].path));
  const html = await exportVideo(root, video, options);
  const wav = fromData(content(html).audio);
  const samples = run(pcm(['-i', 'pipe:0']), wav);
  const source = run(pcm(['-i', 'pipe:0']), original);
  assert.equal(samples.length, 2 * 48000 * video.duration);
  assert.ok(samples.subarray(0, .25 * 96000).every(x => !x));
  assert.ok(samples.subarray(.75 * 96000).every(x => !x));
  for (let n = 0; n < 24000; n++) {
    const mixed = samples.readInt16LE(2 * (12000 + n));
    const input = source.readInt16LE(2 * (60000 + n));
    assert.ok(Math.abs(mixed - input) < 2);
  }
  assert.deepEqual(readFileSync(join(root, video.assets[0].path)), original);
  video.audioClip.inPoint = 2.75;
  await assert.rejects(exportVideo(root, video, options), /音频|配音/);
});

test('24 fps 的移动按钮在第 29 帧触发，离线 HTML、工作台和 MP4 图像与音效一致', integration, async t => {
  const { root, video, mediaAsset } = fixture(t);
  buttonExample(video);
  const click = video.cursor.clicks[0];
  click.sound = mediaAsset('tick', '点击.wav', 'audio', ['-i', 'sine=r=48000:f=1000:d=0.05'], .05);
  const expected = Math.round((29 / 24 + click.soundOffset) * 48000);
  const file = await exportVideo(root, video, options);
  const html = readFileSync(file, 'utf8');
  assert.equal(firstSound(run(pcm(['-i', 'pipe:0']), fromData(content(file).audio))), expected + 1);
  const offline = [];
  await withCanvas(root, html, async (capture, evaluate) => {
    for (const frame of [28, 29]) {
      const state = globalThis.ReviewPlayer.frame(video, frame / 24, cursorAPI);
      const packed = await evaluate('ReviewPlayer.frame(JSON.parse(document.getElementById("content").textContent).video,' + frame + '/24)');
      assert.equal(Boolean(packed.ripple), frame === 29);
      assert.equal(packed.press, state.press);
      assert.equal(packed.pose.x, state.pose.x);
      assert.equal(packed.pose.x, state.scene.elements[0].x + 80);
      assert.equal(packed.pose.y, 79);
      if (frame === 29) {
        assert.equal(packed.elapsed, 0);
        assert.ok(packed.press < 1);
        assert.equal(packed.ripple.x, packed.pose.x);
      }
      const png = await capture(frame);
      offline.push(run(['-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], png));
    }
    const controls = await evaluate(`(async () => {
      const get = id => document.getElementById(id);
      const snap = () => get('stage').toDataURL();
      const before = snap();
      get('captions').click();
      const differs = before !== snap();
      get('captions').click();
      const same = before === snap();
      get('prev').click();
      const prev = get('clock').textContent;
      get('next').click();
      const again = before === snap();
      get('volume').value = .37;
      get('volume').dispatchEvent(new Event('input'));
      get('speed').value = '2';
      get('speed').dispatchEvent(new Event('change'));
      get('seek').value = '.5';
      get('seek').dispatchEvent(new Event('input'));
      const audio = get('voice');
      const at = audio.currentTime;
      await window.setFrame(0);
      get('play').click();
      await new Promise(resolve => setTimeout(resolve, 240));
      get('play').click();
      const paused = audio.paused && audio.currentTime > 0;
      get('play').click();
      for (let n = 0; n < 80 && get('play').textContent === '暂停'; n++)
        await new Promise(resolve => setTimeout(resolve, 50));
      return { differs, same, again, prev, at, volume: audio.volume, speed: audio.playbackRate, paused,
        ended: audio.ended, last: get('clock').textContent };
    })()`, true);
    assert.ok(controls.differs && controls.same && controls.again && controls.paused && controls.ended, JSON.stringify(controls));
    assert.equal(controls.volume, .37);
    assert.equal(controls.speed, 2);
    assert.ok(Math.abs(controls.at - .5) < .001);
    assert.match(controls.prev, /第 28 帧/);
    assert.match(controls.last, /第 47 帧/);
    const fullscreen = await evaluate(`(async () => {
      const button = document.getElementById('full');
      await button.onclick();
      const entered = document.fullscreenElement === document.documentElement;
      await button.onclick();
      return entered && !document.fullscreenElement;
    })()`, true);
    assert.equal(fullscreen, true);
  });
  const movie = await exportVideo(root, video, { ...options, format: 'mp4' });
  const onset = firstSound(run(pcm(['-i', movie])));
  assert.ok(Math.abs(onset - expected) < 480, '点击声音起点 ' + onset);
  const frames = run(['-i', movie, '-vf', 'trim=start_frame=28:end_frame=30,setpts=PTS-STARTPTS',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const size = video.width * video.height * 3;
  assert.equal(frames.length, 2 * size);
  for (let i = 0; i < 2; i++) {
    const frame = frames.subarray(i * size, (i + 1) * size);
    const distance = image => image.reduce((sum, x, j) => sum + Math.abs(x - frame[j]), 0) / size;
    assert.ok(distance(offline[i]) < 2);
    assert.ok(distance(offline[i]) < distance(offline[1 - i]));
  }
});

test('录屏转场写入可见合成像素，原始片段帧不可提取，字幕与指针仍可单独绘制', integration, async t => {
  const { root, video, scene, mediaAsset } = fixture(t, 2);
  video.width = 160;
  video.height = 90;
  video.fps = 12;
  const asset=mediaAsset('source','private-recording.mp4','video',
    ['-i','color=c=red:s=160x90:r=12:d=2','-c:v','libx264','-crf','0','-pix_fmt','yuv420p','-metadata','title=不可发布的录屏'],2);
  const rec = { id:'film',type:'video',asset,x:0,y:0,w:160,h:90,mask:{x:0,y:0,w:12,h:18} };
  scene.end=1;
  scene.elements=[rec];
  scene.transition={type:'slide',duration:1,direction:'left',guide:true};
  video.scenes.push({id:'next',start:1,end:2,background:'#00ff00',elements:[]});
  video.cursor={id:'pointer',size:16,gesture:'auto',motions:[{id:'tour',start:0,duration:1.8,from:[21,27],to:[127,29]}]};
  video.cues=[{id:'subtitle',start:.25,end:1.9,text:'海边见'}];
  const file=await exportVideo(root,video,options);
  const {clips,composites}=content(file);
  assert.equal(clips.length,1);
  assert.equal(clips[0].frames.length,12);
  assert.equal(clips[0].frames.filter(Boolean).length,6);
  assert.ok(clips[0].frames.slice(6).every(x=>x===null));
  assert.deepEqual(Object.keys(composites).map(Number),Array.from({length:12},(_,i)=>6+i));
  const html=readFileSync(file,'utf8');
  assert.ok(!html.includes('不可发布的录屏'));
  assert.ok(!html.includes('private-recording.mp4'));
  const frames=[12,11,6,5,0,17,18,23];
  const captured=[];
  await withCanvas(root,html,async(capture,evaluate)=>{
    for(const n of frames)captured.push(await capture(n));
    const pixel=await evaluate('document.querySelector("canvas").getContext("2d").getImageData(147,50,1,1).data[1]');
    assert.ok(pixel>243);
    await capture(12);
    await evaluate('document.getElementById("captions").click();true');
    const noCaptions = await capture(12);
    assert.notDeepEqual(noCaptions,captured[0]);
    assert.notDeepEqual(noCaptions,fromData(composites[12]));
  });
  const rgb=bytes=>run(['-f','image2pipe','-i','pipe:0','-pix_fmt','rgb24','-f','rawvideo','pipe:1'],bytes);
  const combined=rgb(Buffer.concat(captured));
  const size=160*90*3;
  const first=combined.subarray(4*size,5*size);
  assert.ok(first[0]<4 && first[1]<4 && first[2]<4, '首帧隐私区域应为黑色');
  assert.ok(combined[20*3]>230 && combined[140*3+1]>230,'转场中点显示左右两侧');
  const movie=await exportVideo(root,video,{...options, format:'mp4'});
  const raw=run(['-i',movie,'-pix_fmt','rgb24','-f','rawvideo','pipe:1']);
  assert.equal(raw.length,24*size);
  for (const [index,n] of frames.entries()){
    const a=combined.subarray(size*index,size*(index+1));
    const b=raw.subarray(size*n,size*(n+1));
    assert.ok(a.reduce((s,v,i)=>s+Math.abs(v-b[i]),0)/size<6,'MP4 与独立页不一致，帧 '+n);
  }
});

test('60 秒录屏仅交付选中的 5 秒 RGB 像素，正式版和预览稿都不能还原遮挡和未用声音', integration, async t => {
  const { root, video, scene, mediaAsset } = fixture(t, 5);
  const asset = mediaAsset('recording', '含敏感信息的录屏.mp4', 'video', [
    '-i', 'color=c=red:s=64x48:r=24:d=60', '-f', 'lavfi', '-i', 'sine=f=1000:d=60',
    '-vf', "drawbox=x=0:y=0:w=64:h=48:color=green:t=fill:enable='gte(t,12)*lt(t,17)'," +
      "drawbox=x=0:y=0:w=16:h=16:color=blue:t=fill,drawbox=x=56:y=32:w=8:h=16:color=blue:t=fill",
    '-c:v', 'libx264', '-crf', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-metadata', 'title=非公开标题',
  ], 60);
  mediaAsset('unused', '无关候选.wav', 'audio', ['-i', 'sine=f=220:d=1'], 1);
  video.width = 64;
  video.height = 48;
  const item = { id: 'clip', type: 'video', asset, x: 0, y: 0, w: 64, h: 48, start: 0, end: 5, inPoint: 12,
    mask: [{ x: 0, y: 0, w: 16, h: 16 }, { x: 56, y: 32, w: 8, h: 16 }] };
  scene.elements.push(item);
  const source = readFileSync(join(root, video.assets[0].path));
  assert.equal(probe(join(root, video.assets[0].path)).streams.length, 2);
  const checkPixels = (raw, count) => {
    assert.equal(raw.length, count * 64 * 48 * 3);
    for (let i = 0; i < raw.length; i += 3) {
      const x = i / 3 % 64, y = Math.floor(i / 3 / 64) % 48;
      const hidden = (x < 16 && y < 16) || (x >= 56 && y >= 32);
      assert.ok(raw[i] <= 5 && raw[i + 2] <= 5);
      assert.ok(hidden ? raw[i + 1] <= 5 : raw[i + 1] > 100);
    }
  };
  const rgb = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
  for (const preview of [false, true]) {
    const file = await exportVideo(root, video, { ...options, preview });
    const html = readFileSync(file, 'utf8');
    const data = content(file);
    assert.equal(data.audio, undefined);
    assert.deepEqual(data.pictures, {});
    assert.equal(data.clips.length, 1);
    assert.equal(data.clips[0].frames.length, 120);
    assert.equal(data.video.scenes[0].elements[0].mask, undefined);
    assert.doesNotMatch(html, /含敏感信息的录屏|无关候选|非公开标题|data:video|data:audio/);
    assert.ok(!html.includes(source.subarray(0, 60).toString('base64')));
    const bytes = Buffer.concat(data.clips[0].frames.map(fromData));
    assert.ok(!bytes.includes('非公开标题'));
    checkPixels(run(['-f', 'image2pipe', '-i', 'pipe:0', ...rgb], bytes), 120);
    if (!preview) {
      await withCanvas(root, html, async capture => {
        for (const frame of [119, 12, 0])
          checkPixels(run(['-i', 'pipe:0', ...rgb], await capture(frame)), 1);
      });
    }
  }
  const mp4 = await exportVideo(root, video, { ...options, format: 'mp4' });
  checkPixels(run(['-i', mp4, ...rgb]), 120);
  assert.ok(run(pcm(['-i', mp4])).every(x => x === 0));
  assert.deepEqual(readFileSync(join(root, video.assets[0].path)), source);
  scene.elements.push({ id: 'cover', type: 'card', x: 25, y: 20, w: 18, h: 8, radius: 0, fill: '#000' });
  await assert.rejects(exportVideo(root, video, options), /recording.*遮挡/);
  scene.elements.pop();
  item.mask = { x: 0, y: 0, w: 65, h: 16 };
  await assert.rejects(exportVideo(root, video, { ...options, preview: true }), /遮挡/);
  assert.equal(readdirSync(join(root, 'exports')).length, 3);
});

test('同一素材的不同入点逐帧准确，同一源帧的不同遮挡不允许互相绕过', { skip: !media }, async t => {
  const { root, video, scene, mediaAsset } = fixture(t, 1);
  const asset = mediaAsset('numbered', '动态帧.mp4', 'video', ['-i', 'testsrc=s=64x48:r=24:d=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p'], 3);
  const el = { id: 'first', type: 'video', asset, x: 0, y: 0, w: 64, h: 48, start: 0, end: .5, inPoint: 0 };
  const second = { ...el, id: 'second', start: .5, end: 1, inPoint: 2 };
  scene.elements.push(el, second);
  const clips = content(await exportVideo(root, video, options)).clips;
  assert.deepEqual(clips.map(c => [c.first, c.frames.length]), [[0, 12], [12, 12]]);
  const rgb = ['-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
  const expected = run(['-i', join(root, video.assets[0].path), '-vf',
    "select='lt(n,12)+between(n,48,59)',setpts=N/(24*TB),scale=64:48:flags=neighbor", ...rgb]);
  const frames = Buffer.concat(clips.flatMap(clip => clip.frames.map(fromData)));
  const actual = run(['-f', 'image2pipe', '-i', 'pipe:0', ...rgb], frames);
  assert.ok(actual.equals(expected), '原素材的第 0–11、48–59 帧应连续且无重复');
  second.inPoint = .25;
  second.mask = { x: 0, y: 0, w: 20, h: 15 };
  await assert.rejects(exportVideo(root, video, options), /遮挡不一致/);
  second.inPoint = 2;
  scene.camera = { x: 0, y: 0, zoom: 2, keyframes: { x: [
    { time: 0, value: 0 }, { time: .75, value: -12 }, { time: 1, value: 0 },
  ] } };
  await assert.rejects(exportVideo(root, video, options), /numbered.*裁切/);
  delete scene.camera.keyframes;
  scene.elements.push({ id: 'guard', type: 'card', x: 0, y: 0, w: 20, h: 15, start: .5, end: 1, radius: 0 });
  assert.equal(content(await exportVideo(root, video, options)).clips.length, 2);
});

test('静态图片按镜头实际位置核对整图，不能用原始坐标绕过遮挡', integration, async t => {
  const { root, video, scene } = fixture(t);
  const data = run(['-f', 'lavfi', '-i', 'color=c=red:s=16x16', '-frames:v', '1', '-c:v', 'png',
    '-f', 'image2pipe', 'pipe:1']);
  const path = 'assets/原图.png';
  writeFileSync(join(root, path), data);
  video.assets = [{ id: 'photo', type: 'image', path, sha256: checksum(data) }];
  scene.elements.push({ id: 'poster', type: 'image', asset: 'photo', x: 2, y: 4, w: 16, h: 16 });
  scene.camera = { x: -8, y: 0, zoom: 2 };
  await assert.rejects(exportVideo(root, video, options), /photo.*遮挡/);
  scene.camera.x = 12;
  assert.ok(content(await exportVideo(root, video, options)).pictures.photo);
});

test('50 秒短配音导出 1200 帧，音频补静音到片尾且进度递增', { ...integration, timeout: 240000 }, async t => {
  const { root, video, scene, mediaAsset } = fixture(t, 50);
  video.width = 64;
  video.height = 48;
  scene.elements.push({ id: 'ending', type: 'card', x: 0, y: 0, w: 64, h: 48, radius: 0,
    start: 49.95, end: 50, fill: '#000000' });
  video.audio = mediaAsset('short', '短配音.wav', 'audio', ['-i', 'sine=r=24000:f=600:d=0.25'], .25);
  const progress = [];
  const movie = await exportVideo(root, video, { ...options, format: 'mp4', onProgress: n => progress.push(n) });
  assert.ok(progress.length > 2 && progress.every((x, i) => i === 0 || x > progress[i - 1]));
  const { streams } = probe(movie);
  const track = streams.find(s => s.codec_type === 'video');
  assert.equal(track.avg_frame_rate, '24/1');
  assert.equal(Number(track.nb_frames), 1200);
  assert.equal(Number(track.duration), 50);
  assert.equal(Number(streams.find(s => s.codec_type === 'audio').duration), 50);
  const end = run(['-i', movie, '-vf', 'trim=start_frame=1199,setpts=PTS-STARTPTS',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  assert.equal(end.length, 64 * 48 * 3);
  assert.ok(end.every(channel => channel < 5));
});

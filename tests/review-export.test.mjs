import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { exportVideo } from '../workbench/review/export.mjs';
import { findBrowser } from '../workbench/review/export-media.mjs';
import { checksum } from '../workbench/review/project.mjs';

const options = { version: 3, name: '测试工程 / 分镜', format: 'html' };
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
const ffprobe = process.env.FFPROBE_PATH || 'ffprobe';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'review-exports-'));
  t.after(() => {
    if (dirname(root) === tmpdir()) rmSync(root, { force: true, recursive: true, maxRetries: 5 });
  });
  mkdirSync(join(root, 'runtime'));
  mkdirSync(join(root, 'assets'));
  copyFileSync(new URL('../workbench/runtime.bundle.js', import.meta.url), join(root, 'runtime/runtime.bundle.js'));
  copyFileSync(new URL('../workbench/review/runtime/player.js', import.meta.url), join(root, 'runtime/player.js'));
  const video = JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url)));
  return { root, video };
}

function content(file) {
  const html = readFileSync(file, 'utf8');
  return JSON.parse(html.match(/<script id="content" type="application\/json">(.*?)<\/script>/s)[1]);
}

test('正式文件、预览稿各自独立，播放器保留名牌，拒绝审阅信息、闲置资源与外部脚本', async t => {
  const { root, video } = fixture(t);
  const secret = '不得交付的截图与提示词';
  video.annotations = [{ prompt: secret }];
  video.scenes[0].elements[0].notes = secret;
  video.scenes[0].elements.find(item => item.type === 'custom').text = secret;
  const other = structuredClone(video);
  const injected = '</script><script>window.compromised=true</script>';
  other.scenes[0].elements[0].text = injected;
  const [official, preview] = await Promise.all([
    exportVideo(root, video, options),
    exportVideo(root, other, { ...options, preview: true }),
  ]);
  assert.match(basename(official), /^测试工程_分镜-正式版V3-.*\.html$/);
  assert.match(basename(preview), /预览稿V3/);
  assert.deepEqual(content(official).video.cursor.tag, video.cursor.tag);
  assert.equal(content(official).video.scenes[0].elements[0].text, video.scenes[0].elements[0].text);
  assert.equal(content(preview).video.scenes[0].elements[0].text, injected);
  for (const path of [official, preview]) {
    const html = readFileSync(path, 'utf8');
    assert.ok(!html.includes(secret) && !html.includes(injected) && !html.includes(root));
    assert.doesNotMatch(html, /<script\s+src=/);
  }
  assert.equal(readdirSync(join(root, 'exports')).length, 2);
  assert.deepEqual(video.annotations, [{ prompt: secret }]);
});

test('JSON 保留交换所需的对象数据，SRT 从当前版本生成，不覆盖同名导出', async t => {
  const { root, video } = fixture(t);
  video.history = [{ note: '内部意见' }];
  const json = await exportVideo(root, video, { ...options, format: 'json' });
  const copy = JSON.parse(readFileSync(json, 'utf8'));
  assert.equal(copy.history, undefined);
  assert.deepEqual(copy.scenes, video.scenes);
  assert.deepEqual(copy.required, video.required);
  const first = await exportVideo(root, video, { ...options, format: 'srt' });
  video.cues[0].text = '新版字幕';
  const second = await exportVideo(root, video, { ...options, format: 'srt' });
  assert.notEqual(first, second);
  assert.doesNotMatch(readFileSync(first, 'utf8'), /新版字幕/);
  assert.match(readFileSync(second, 'utf8'), /^1\n00:00:01,350 --> 00:00:04,800\n新版字幕\n\n2/);
});

test('遮挡、裁切和替换运行库不得直接输出，失败保留上一份成片', async t => {
  const { root, video } = fixture(t);
  const safe = await exportVideo(root, video, options);
  for (const preview of [false, true]) {
    for (const flag of [{ private: true }, { trim: [0, 5] }]) {
      const source = structuredClone(video);
      Object.assign(source.scenes[0].elements[0], flag);
      await assert.rejects(exportVideo(root, source, { ...options, preview }), /裁切|遮挡|隐私|private|trim/);
    }
  }
  writeFileSync(join(root, 'runtime/player.js'), 'throw Error("untrusted");');
  await assert.rejects(exportVideo(root, video, options), /运行库/);
  assert.deepEqual(readdirSync(join(root, 'exports')), [basename(safe)]);
});

function available(program) {
  try {
    execFileSync(program, ['-version'], { windowsHide: true, stdio: 'ignore', timeout: 5000 });
    return true;
  } catch { return false; }
}

const media = available(ffmpeg) && available(ffprobe);
function addPicture(root, video) {
  const image = execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=orange:s=32x32',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { windowsHide: true });
  const path = 'assets/素材.png';
  writeFileSync(join(root, path), image);
  video.assets = [
    { id: 'art', path, type: 'image', sha256: checksum(image) },
    { id: 'unused', path: 'assets/未选.png', type: 'image' },
  ];
  writeFileSync(join(root, 'assets/未选.png'), image);
  video.scenes[0].elements.push({ id: 'add', type: 'image', x: 20, y: 20, w: 32, h: 32, asset: 'art' });
  return path;
}

test('交付资源只带使用的图像像素，素材发生变化时不能误用', { skip: !media }, async t => {
  const { root, video } = fixture(t);
  delete video.cursor;
  video.cues = [];
  const path = addPicture(root, video);
  const file = await exportVideo(root, video, options);
  const { pictures } = content(file);
  assert.deepEqual(Object.keys(pictures), ['art']);
  assert.match(pictures.art, /^data:image\/png;base64,/);
  assert.ok(!readFileSync(file, 'utf8').includes(path));
  video.assets[0].private = true;
  await assert.rejects(exportVideo(root, video, options), /遮挡/);
  delete video.assets[0].private;
  video.scenes[0].elements.at(-1).x = -10;
  await assert.rejects(exportVideo(root, video, options), /裁切/);
  video.scenes[0].elements.at(-1).x = 20;
  writeFileSync(join(root, path), 'changed');
  await assert.rejects(exportVideo(root, video, options), /变化|不一致/);
});

test('HTML 逐处验证图像，合成 PNG 和 MP4 保留遮挡后的画面', {
  skip: !media || !findBrowser(), timeout: 90000,
}, async t => {
  const { root, video } = fixture(t);
  addPicture(root, video);
  const safe = await exportVideo(root, video, options);
  assert.match(content(safe).pictures.art, /^data:image\/png;base64,/);
  const image = video.scenes[0].elements.at(-1);
  const scene = { id: 'poster', start: 0, end: .25, elements: [image] };
  const poster = { ...video, duration: scene.end, scenes: [scene], required: [], cues: [] };
  delete poster.cursor;
  const cover = { id: 'cover', type: 'card', x: 0, y: 0, w: 1280, h: 720, fill: '#000', radius: 0 };
  poster.scenes.push({ ...scene, id: 'other', elements: [cover] });
  await assert.rejects(exportVideo(root, poster, options), /重叠/);
  poster.scenes.pop();
  scene.elements.push(cover);
  await assert.rejects(exportVideo(root, poster, options), /poster.*art.*add.*遮挡/);
  // 相同素材在另一处完整露出，仍要拦截第一处仅遮住一列像素的预览稿。
  scene.elements.push({ ...image, id: 'second', x: 90 });
  cover.w = image.x + 1;
  await assert.rejects(exportVideo(root, poster, { ...options, preview: true }), /art.*add.*遮挡/);
  assert.deepEqual(readdirSync(join(root, 'exports')), [basename(safe)]);
  cover.w = 1280;
  scene.elements.pop();
  for (const format of ['png', 'mp4']) {
    const file = await exportVideo(root, poster, { ...options, format });
    const data = execFileSync(ffmpeg, ['-v', 'error', '-i', file, '-vf', 'crop=32:32:20:20',
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { windowsHide: true });
    assert.equal(data.length, 32 * 32 * 3 * (format === 'png' ? 1 : 6));
    assert.ok(data.every(channel => channel < 5));
  }
});

test('独立浏览器并发生成画布 PNG 与 MP4，短配音不截尾，任务期间不读取新编辑', {
  skip: !media || !findBrowser(), timeout: 90000,
}, async t => {
  const { root, video } = fixture(t);
  video.scenes = [video.scenes[0]];
  video.scenes[0].end = video.duration = 0.5;
  video.required = ['headline', 'launch'];
  delete video.cursor;
  video.cues = [];
  video.audio = 'voice';
  const path = 'assets/旁白.wav';
  execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc', '-t', '0.15', join(root, path)],
    { windowsHide: true });
  video.assets = [{ id: video.audio, path, type: 'audio', sha256: checksum(readFileSync(join(root, path))) }];
  const html = await exportVideo(root, video, options);
  assert.match(content(html).audio, /^data:audio\/wav;base64,/);
  const outputs = Promise.all([
    exportVideo(root, video, { ...options, format: 'mp4' }),
    exportVideo(root, video, { ...options, format: 'png', time: 0.1 }),
  ]);
  video.duration = 3;
  writeFileSync(join(root, path), 'Changed during export');
  const [movie, frame] = await outputs;
  const data = readFileSync(frame);
  assert.equal(data.readUInt32BE(16), 1280);
  assert.equal(data.readUInt32BE(20), 720);
  const info = JSON.parse(execFileSync(ffprobe, ['-v', 'error', '-show_entries',
    'stream=codec_type,nb_frames', '-of', 'json', movie], { windowsHide: true }));
  assert.equal(Number(info.streams.find(s => s.codec_type === 'video').nb_frames), 12);
  assert.ok(info.streams.some(s => s.codec_type === 'audio'));
  execFileSync(ffmpeg, ['-v', 'error', '-xerror', '-i', movie, '-f', 'null', '-'], { windowsHide: true });
  video.duration = 0.5;
  execFileSync(ffmpeg, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc', '-t', '0.51', join(root, path)],
    { windowsHide: true });
  video.assets[0].sha256 = checksum(readFileSync(join(root, path)));
  await assert.rejects(exportVideo(root, video, options), /配音超过视频时长/);
  assert.equal(readdirSync(join(root, 'exports')).length, 3);
});

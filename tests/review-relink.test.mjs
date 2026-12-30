import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { adoptReplacement, findMissing, relink } from '../workbench/review/relink.mjs';
import { exportVideo } from '../workbench/review/export.mjs';
import { checksum, initProject, inspect } from '../workbench/review/project.mjs';
import { act, read, version } from '../workbench/review/store.mjs';

const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
function available(cmd) {
  try {
    execFileSync(cmd, ['-version'], { windowsHide: true, stdio: 'ignore' });
    return true;
  } catch { return false; }
}
const media = available(ffmpeg) && available(process.env.FFPROBE_PATH || 'ffprobe');
function png(color) {
  return execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=' + color + ':s=8x8',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { windowsHide: true });
}
const upload = (name, bytes) => ({ name, data: bytes.toString('base64') });
const apply = { apply: true };

function fixture(t, original = Buffer.from('图像数据')) {
  const temp = mkdtempSync(join(tmpdir(), 'review-relink-'));
  t.after(() => {
    if (dirname(temp) === tmpdir()) rmSync(temp, { force: true, recursive: true, maxRetries: 3 });
  });
  const path = 'assets/原图/海报.png';
  const source = join(temp, 'video.json');
  const video = {
    width: 64, height: 64, duration: 1, fps: 24, cues: [], required: ['pic'],
    assets: [{ id: 'art', type: 'image', path }],
    scenes: [
      { id: 'start', start: 0, end: .5, elements: [{ id: 'pic', type: 'image', asset: 'art', x: 8, y: 8, w: 8, h: 8 }] },
      { id: 'next', start: .5, end: 1, elements: [] },
    ],
  };
  mkdirSync(dirname(join(temp, path)), { recursive: true });
  writeFileSync(join(temp, path), original);
  writeFileSync(source, JSON.stringify(video));
  const root = initProject(temp, '测试工程', source);
  const file = join(root, path);
  const selected = join(temp, '指定目录');
  mkdirSync(join(selected, '一级', '二级'), { recursive: true });
  return { root, file, selected, original, path, video: read(root).video };
}

test('指定目录递归按内容找回改名原图，确认前不写入，确认后可重开并导出，版本与历史快照不变',
  { skip: !media }, async t => {
    const { root, file, selected, original, video, path } = fixture(t, png('red'));
    const before = readFileSync(join(root, 'project.json'));
    assert.deepEqual(findMissing(root, video), []);
    renameSync(file, join(selected, '一级', '二级', '新名字.png'));
    assert.deepEqual(findMissing(root, video), [{ id: 'art', path, scenes: ['start'], reason: '素材文件缺失' }]);
    const opts = { format: 'html', name: '验收', version: 1 };
    await assert.rejects(exportVideo(root, video, opts), /素材缺失/);
    const result = relink(root, video, selected);
    assert.equal(result.items[0].status, 'matched');
    assert.equal(result.items[0].match, '一级/二级/新名字.png');
    assert.ok(!existsSync(file));
    assert.deepEqual(relink(root, video, selected, apply).restored, ['art']);
    assert.deepEqual(readFileSync(file), original);
    assert.deepEqual(findMissing(root, video), []);
    assert.deepEqual(readFileSync(join(root, 'project.json')), before);
    assert.deepEqual(version(root, 1), video);
    assert.equal(inspect(root).ok, true);
    const html = await exportVideo(root, read(root).video, opts);
    assert.match(readFileSync(html, 'utf8'), /data:image\/png;base64/);
  });

test('工程内先找回原件，未匹配时仅用所选文件，浏览器文件名不改变原路径', t => {
  const { root, file, video, original } = fixture(t);
  const local = join(root, 'assets', '移动后.png');
  renameSync(file, local);
  assert.equal(relink(root, video).items[0].match, 'assets/移动后.png');
  assert.deepEqual(relink(root, video, [], apply).restored, ['art']);
  unlinkSync(local);
  unlinkSync(file);
  assert.equal(relink(root, video).items[0].status, 'missing');
  assert.throws(() => relink(root, video, [upload('../错误.png', original)], apply), /文件名/);
  assert.throws(() => relink(root, video, [{ name: '候选.png', data: '!!' }], apply), /base64/);
  assert.equal(relink(root, video, [upload('目录/移动后.png', original)], apply).items[0].status, 'restored');
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(relink(root, video, [], apply), { items: [], restored: [] });
});

test('不覆盖错误同名文件，不按文件名恢复，摘要缺失或存在多份候选时要求核对', t => {
  const { root, file, video, original } = fixture(t);
  const different = Buffer.from('同名但内容不同');
  const first = upload('候选.png', original);
  writeFileSync(file, different);
  assert.equal(relink(root, video, [first], apply).items[0].status, 'conflict');
  assert.deepEqual(readFileSync(file), different);
  unlinkSync(file);
  assert.equal(relink(root, video, [upload('海报.png', different)], apply).items[0].status, 'conflict');
  const duplicate = relink(root, video, [first, upload('另一份.png', original)], apply);
  assert.equal(duplicate.items[0].status, 'ambiguous');
  assert.equal(duplicate.items[0].candidates.length, 2);
  delete video.assets[0].sha256;
  assert.equal(relink(root, video, [first], apply).items[0].status, 'unverified');
  assert.ok(!existsSync(file));
});

test('拒绝越界路径、链接目标和链接候选目录，不能将素材写出工程', t => {
  const { root, file, video, original, selected } = fixture(t);
  unlinkSync(file);
  const outside = join(selected, '海报.png');
  writeFileSync(outside, original);
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(selected, join(root, 'assets', '外部'), type);
  assert.equal(relink(root, video, [], apply).items[0].status, 'missing');
  assert.throws(() => relink(root, video, join(root, 'assets', '外部'), apply), /链接/);
  for (const path of ['assets/外部/新图.png', 'assets/../project.json', 'assets/子目录/../../新图.png', 'C:/outside.png']) {
    video.assets[0].path = path;
    assert.equal(relink(root, video, [upload('候选.png', original)], apply).items[0].status, 'conflict');
  }
  assert.ok(!existsSync(join(selected, '新图.png')));
  assert.deepEqual(readFileSync(outside), original);
});

test('手动采用不同内容时新建素材引用并校验解码，未保存时原工程和旧版文件均保留',
  { skip: !media }, t => {
    const { root, video, file, original } = fixture(t, png('blue'));
    const data = png('yellow');
    const sha256 = checksum(data);
    const input = upload('替换.PNG', data);
    assert.throws(() => adoptReplacement(root, video, 'art', upload('错误.mp4', data)), /类型/);
    assert.throws(() => adoptReplacement(root, video, 'art', upload('坏图.png', Buffer.from('无效图片'))), /解码/);
    assert.throws(() => adoptReplacement(root, video, 'art', upload('相同.png', original)), /原件/);
    video.scenes[0].elements[0].locked = true;
    assert.throws(() => adoptReplacement(root, video, 'art', input), /解锁/);
    delete video.scenes[0].elements[0].locked;
    const next = adoptReplacement(root, video, 'art', input);
    const path = 'assets/' + sha256 + '.png';
    assert.deepEqual(next.assets, [{ id: 'replacement-' + sha256, type: 'image', path, sha256 }]);
    assert.equal(next.scenes[0].elements[0].asset, next.assets[0].id);
    assert.deepEqual(readFileSync(join(root, path)), data);
    assert.deepEqual(readFileSync(file), original);
    assert.deepEqual(read(root).video, video);
    assert.deepEqual(version(root, 1), video);
    assert.equal(inspect(root, next).ok, true);
    const draft = act(root, { type: 'replace', version: 1, draftRevision: 0, video: next });
    assert.deepEqual(draft.draft, next);
    assert.deepEqual(draft.video, video);
    const saved = act(root, { type: 'save', version: 1, draftRevision: draft.draftRevision });
    assert.equal(saved.version, 2);
    assert.deepEqual(version(root, 2), next);
    assert.deepEqual(version(root, 1), video);
    assert.deepEqual(readFileSync(file), original);
  });

test('定位音频影响的分镜，替换时检查解码和音频裁剪边界', { skip: !media }, t => {
  const { root, video } = fixture(t);
  video.audio = 'voice';
  video.audioClip = { start: .5, end: .9, inPoint: .1 };
  video.assets.push({ id: 'voice', type: 'audio', path: 'audio/原配音.wav', sha256: '0'.repeat(64) });
  assert.deepEqual(findMissing(root, video)[0].scenes, ['next']);
  const sample = d => {
    const path = join(root, 'test-' + d + '.wav');
    execFileSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=' + d, path], { windowsHide: true });
    return readFileSync(path);
  };
  assert.throws(() => adoptReplacement(root, video, 'voice', upload('短音频.wav', sample(.3))), /音频片段/);
  const next = adoptReplacement(root, video, 'voice', upload('新音频.wav', sample(.6)));
  assert.equal(next.audio, next.assets.at(-1).id);
  assert.match(next.assets.at(-1).path, /^audio\/[a-f\d]{64}\.wav$/);
  assert.equal(next.assets.at(-1).duration, .6);
  assert.deepEqual(findMissing(root, next), []);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import * as api from '../assets/cursor/index.js';
import { buildMotion } from '../workbench/motion.js';
import { inspect, runtimeInfo, scripts } from '../workbench/review/project.mjs';
import { act, read } from '../workbench/review/store.mjs';
import { upgradeProject } from '../workbench/review/upgrade.mjs';
import { legacyVideo, migrateLegacy } from '../workbench/review/legacy.mjs';
import { legacyPlayback } from '../workbench/review/runtime/legacy.mjs';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const sample = new URL('../workbench/project.json', import.meta.url);
const cli = fileURLToPath(new URL('../scripts/video-review.mjs', import.meta.url));

function fixture(t) {
  const temp = mkdtempSync(join(tmpdir(), 'cursor-profile-'));
  t.after(() => {
    if (dirname(temp) === tmpdir()) rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const old = join(temp, '原工作台');
  mkdirSync(old);
  copyFileSync(sample, join(old, 'project.json'));
  for (const key of ['motion.js', 'scene.js', 'runtime.bundle.js']) copyFileSync(scripts[key], join(old, key));
  return { old, temp };
}

function player(root) {
  const sandbox = { Path2D: class {} };
  const info = runtimeInfo(root, read(root).video);
  assert.equal(info.mode, 'draw');
  assert.equal(info.edit, false);
  for (const key of info.names) runInNewContext(readFileSync(join(root, 'runtime', key), 'utf8'), sandbox);
  return sandbox.ReviewPlayer;
}

test('AC17、AC21、AC22 旧示例反向核对 1200 帧，预检不改工程，仅升级副本修正六帧松手姿态，恢复后复现旧帧', t => {
  const { old, temp } = fixture(t);
  const cfg = json(sample);
  const before = readFileSync(join(old, 'project.json'));
  const reference = buildMotion(cfg, api);
  const root = migrateLegacy(temp, '原画面', old);
  const current = read(root), renderer = player(root);
  const plan = upgradeProject(root);
  assert.deepEqual(read(root), current);
  const upgraded = upgradeProject(root, { apply: true, projectId: plan.projectId, revision: plan.revision });
  const state = read(upgraded.root), modern = player(upgraded.root);
  assert.equal(state.version, 2);
  assert.notEqual(state.id, current.id);
  assert.equal(state.video.legacy.fixRelease, true);
  assert.deepEqual(read(root), current);
  assert.equal(current.video.legacy.fixRelease, false);
  assert.equal(inspect(upgraded.root).ok, true);
  assert.equal(renderer.objects(current.video, 4).length, 0);
  const changed = [];
  const legacy = renderer.motion(current.video), fixed = modern.motion(state.video);
  for (let i = 1199; i >= 0; i--) {
    const at = i / 24, a = legacy(at), b = fixed(at);
    assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(reference.poseAt(at))));
    if (a.kind !== b.kind) changed.push(i);
    assert.equal(a.x, b.x);
    assert.equal(a.y, b.y);
  }
  assert.deepEqual(changed, [657, 656, 655, 654, 653, 652]);
  assert.equal(fixed(27.15).kind, 'arrow');
  assert.equal(legacy(27.15).kind, 'grab');
  const restored = act(upgraded.root, { type: 'restore', projectId: state.id, version: state.version,
    draftRevision: state.draftRevision, target: 1 });
  assert.equal(restored.version, 3);
  assert.equal(modern.frame(restored.video, 652 / 24).pose.kind, 'grab');
  assert.deepEqual(readFileSync(join(old, 'project.json')), before);
});

test('AC21 CLI 明确选择浏览器草稿及配音，保留旧磁盘版、旧导出和定时点，不自动引用同名音轨', t => {
  const { old, temp } = fixture(t);
  const dir = join(old, 'exports');
  mkdirSync(dir);
  const recording = join(dir, 'narration.mp3');
  writeFileSync(recording, 'original recording');
  const draft = json(sample);
  draft.tag = '草稿名牌';
  draft.motions[1].via = [{ x: 510, y: 310, at: .35 }];
  draft.notes = '审阅内部信息';
  draft.motions[1].notes = draft.notes;
  const file = join(temp, '浏览器草稿.json');
  writeFileSync(file, JSON.stringify(draft));
  const root = execFileSync(process.execPath, [cli, 'migrate', old, '示例', '--root', temp,
    '--draft', file, '--audio', recording], { encoding: 'utf8', windowsHide: true }).trim();
  const { video } = read(root);
  assert.equal(video.legacy.tag, draft.tag);
  assert.ok(!JSON.stringify(legacyPlayback(video.legacy)).includes(draft.notes));
  const pose = player(root).motion(video)(2.25);
  assert.ok(Math.hypot(pose.x - 510, pose.y - 310) < 1e-6);
  assert.equal(video.assets[0].id, video.audio);
  assert.equal(readFileSync(join(root, video.assets[0].path), 'utf8'), 'original recording');
  const backup = join(root, 'legacy-source');
  assert.deepEqual(json(join(backup, 'project.json')), json(sample));
  assert.deepEqual(json(join(backup, 'selected-draft.json')), draft);
  assert.deepEqual(readFileSync(join(backup, 'exports', 'narration.mp3')), readFileSync(recording));
  const original = read(migrateLegacy(temp, '示例', old));
  assert.equal(original.video.legacy.tag, json(sample).tag);
  assert.equal(original.video.audio, undefined);
  assert.ok(existsSync(recording));
});

test('旧版不可信或缺少配套脚本时中止，外部 JSON 仅接受可识别的创作者布局', t => {
  const { old, temp } = fixture(t);
  writeFileSync(join(old, 'scene.js'), 'throw Error("untrusted")');
  assert.throws(() => migrateLegacy(temp, '拒绝', old), /未知定制/);
  rmSync(join(old, 'scene.js'));
  assert.throws(() => migrateLegacy(temp, '拒绝', old), /不完整/);
  assert.equal(existsSync(join(temp, '拒绝')), false);
  const unrecognized = json(sample);
  delete unrecognized.layout.CLOSING;
  assert.throws(() => legacyVideo(unrecognized), /锚点|布局/);
  const standalone = join(temp, '旧导出.json');
  copyFileSync(sample, standalone);
  assert.equal(inspect(migrateLegacy(temp, '独立', standalone)).ok, true);
});

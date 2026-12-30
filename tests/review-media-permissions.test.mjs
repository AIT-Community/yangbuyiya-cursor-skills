import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { here, initProject, json } from '../workbench/review/project.mjs';
import { createReviewServer } from '../workbench/review/service.mjs';
import { read } from '../workbench/review/store.mjs';
import { upgradeProject } from '../workbench/review/upgrade.mjs';
import { prepareVoice } from '../workbench/review/voice.mjs';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const denied = /需要完整编辑权限/;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'review-media-rights-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const source = join(dir, 'video.json');
  const video = json(join(here, 'runtime/demo.json'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets/cover.png'), '原图');
  video.assets = [{ id: 'art', type: 'image', path: 'assets/cover.png' }];
  video.scenes[0].elements.push({ id: 'cover', type: 'image', asset: 'art', x: 2, y: 2, w: 32, h: 32 });
  writeFileSync(source, JSON.stringify(video));
  const root = initProject(dir, '受限工程', source);
  const settings = join(dir, 'voice.json');
  // Invalid speech settings also prevent accidental real synthesis if a guard regresses.
  writeFileSync(settings, '{}');
  const cli = (project, ...args) => spawnSync(process.execPath,
    [join(here, '../../scripts/video-review.mjs'), 'voice', project, settings, ...args],
    { windowsHide: true, encoding: 'utf8' });
  return { root, cli };
}

test('只读与仅鼠标编辑工程拒绝浏览器更换素材、试听和命令行配音，且不产生新文件', async t => {
  const { root, cli } = fixture(t);
  const service = createReviewServer();
  const origin = await service.listen();
  t.after(() => { service.server.closeAllConnections(); service.server.close(); });
  const base = service.register(root);
  const { id: projectId, revision, version, draftRevision } = read(root);
  const manifest = join(root, 'runtime/manifest.json');
  const before = readFileSync(join(root, 'project.json'));
  for (const mode of ['cursor', 'draw']) {
    writeFileSync(manifest, JSON.stringify({ ...json(manifest), mode }));
    for (const [path, op] of [
      ['replace', { revision, apply: true, id: 'art', file: { name: '另一张图.png', data: png } }],
      ['voice', { version, draftRevision }],
    ]) {
      const response = await fetch(base + path, {
        method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId, ...op }),
      });
      assert.equal(response.status, 400, mode + '/' + path);
      assert.match((await response.json()).error, denied);
    }
    const result = cli(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, denied);
    let called = false;
    await assert.rejects(prepareVoice(root, read(root).video, {
      voice: 'local-zh-CN', rate: '+0%', lines: ['一', '二', '三'],
    }, async () => { called = true; return Buffer.alloc(2400); }), denied);
    assert.equal(called, false);
    assert.equal(existsSync(join(root, 'audio')), false);
    assert.deepEqual(readdirSync(join(root, 'assets')), ['cover.png']);
    assert.deepEqual(readFileSync(join(root, 'project.json')), before);
  }
});

test('命令行配音按指定基线核对运行库，升级后新版本可配音，旧版仍只读', t => {
  const { root, cli } = fixture(t);
  copyFileSync(join(here, 'runtime/player-v1.js'), join(root, 'runtime/player.js'));
  const upgraded = upgradeProject(root, { apply: true });
  const archived = cli(upgraded.root, '--base', '1');
  assert.equal(archived.status, 1);
  assert.match(archived.stderr, denied);
  // Supported versions proceed to input validation without invoking a speech service.
  assert.match(cli(upgraded.root).stderr, /声线或语速无效/);
});

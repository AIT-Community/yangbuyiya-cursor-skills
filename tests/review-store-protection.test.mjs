import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { initProject } from '../workbench/review/project.mjs';
import { act, read } from '../workbench/review/store.mjs';

function fixture(t) {
  const parent = mkdtempSync(join(tmpdir(), 'review-storage-'));
  t.after(() => rmSync(parent, { recursive: true, force: true, maxRetries: 3 }));
  const root = initProject(parent, '保留手调');
  function run(type, op) {
    const { id: projectId, version, draftRevision } = read(root);
    return act(root, { type, projectId, version, draftRevision, ...op });
  }
  return { root, run };
}

test('旧标题接口不能抹掉草稿中的尺寸或锁定，保留手调后仍可修订标题', t => {
  const { root, run } = fixture(t);
  const { video } = read(root);
  const stale = structuredClone(video);
  stale.scenes[0].elements[0].text = '手动标题';
  const title = video.scenes[0].elements[0];
  title.size += 2;
  const sized = run('edit', { video });
  assert.throws(() => run('draft', { video: stale }), /只能修改标题/);
  assert.deepEqual(read(root), sized);
  title.text = '手动标题';
  assert.deepEqual(run('draft', { video }).draft, video);
  title.locked = true;
  const locked = run('edit', { video });
  assert.throws(() => run('draft', { video: stale }), /锁定/);
  assert.deepEqual(read(root), locked);
});

test('历史快照格式或运行库记录异常时拒绝恢复，当前工程可重开且入口文件未被改写', t => {
  const { root, run } = fixture(t);
  const { video } = read(root);
  video.scenes[0].elements[0].text = '保留当前标题';
  run('edit', { video });
  run('save');
  const file = join(root, 'project.json');
  const manifest = JSON.parse(readFileSync(file));
  for (const patch of [{ engineVersion: undefined }, { engineVersion: 99 }, { schemaVersion: 99 }]) {
    const invalid = structuredClone(manifest);
    Object.assign(invalid.history[0], patch);
    const raw = JSON.stringify(invalid);
    writeFileSync(file, raw);
    assert.throws(() => run('restore', { target: 1 }), /不兼容/);
    assert.equal(readFileSync(file, 'utf8'), raw);
    assert.deepEqual(read(root).video, video);
  }
});

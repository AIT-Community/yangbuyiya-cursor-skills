import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  act, create, diffPaths, preview, read, shot, version,
} from '../workbench/review/store.mjs';

const demo = JSON.parse(readFileSync(new URL('../workbench/review/runtime/demo.json', import.meta.url)));
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const request = {
  prompt: '把这里的标题放大',
  anchor: { sceneId: 'intro', time: 1, localTime: 1, frame: 24, elementId: 'headline',
    rect: { x: 80, y: 185, w: 540, h: 172 }, range: [0.5, 2] },
  shots: { original: pixel, annotated: pixel, crop: pixel },
};
const title = video => video.scenes[0].elements.find(el => el.id === 'headline');
const edit = (base, fn) => {
  const copy = structuredClone(base);
  fn(title(copy), copy);
  return copy;
};
const idOf = ({ id, round, attempt }) => ({ id, round, attempt });
const expected = ({ version, draftRevision, id }) => ({ version, draftRevision, projectId: id });

function project(t, video = demo) {
  const root = mkdtempSync(join(tmpdir(), 'cursor-review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  create(root, '相同名称', video);
  const run = (type, payload = {}) => act(root, { ...expected(read(root)), ...payload, type });
  const submit = (...requests) => run('submit', { requests }).items;
  const claim = (id, retry = false) => run('claim', { id, retry }).items.find(item => id === item.id);
  const result = (item, fn, opts = {}) => {
    const base = version(root, item.base);
    const video = edit(base, fn);
    return run('result', { ...idOf(item), video, summary: item.prompt,
      paths: diffPaths(base, video), ...opts });
  };
  const draft = text => run('draft', { video: edit(read(root).video, t => { t.text = text; }) });
  return { root, run, submit, claim, result, draft };
}

test('不能用同一标识把可编辑标题替换成纯色块', () => {
  const replacement = edit(demo, el => { el.type = 'card'; delete el.text; });
  assert.throws(() => diffPaths(demo, replacement), /更换类型.*headline/);
});

test('独立工程、草稿保护、截图与批次原子发布', t => {
  const a = project(t), b = project(t);
  const initial = read(a.root);
  assert.notEqual(initial.id, read(b.root).id);
  assert.throws(() => create(a.root, '重复', demo), /不能覆盖/);
  a.draft('手动标题');
  assert.throws(() => a.run('draft', { ...expected(initial), video: null }), /已更新/);
  assert.throws(() => a.submit(request, { ...request, shots: {} }), /参考画面/);
  assert.equal(read(a.root).version, 1);
  assert.equal(read(a.root).items.length, 0);
  assert.equal(title(read(a.root).draft).text, '手动标题');
  assert.throws(() => a.submit({ ...request, anchor: { ...request.anchor, elementId: 'absent' } }), /定位/);
  const [x, y] = a.submit(request, { ...request, prompt: '标题改白' });
  assert.equal(x.batch, y.batch);
  assert.equal(x.base, 2);
  const evidence = JSON.parse(readFileSync(join(a.root, x.requestFile)));
  assert.deepEqual(evidence.anchor, request.anchor);
  assert.equal(evidence.projectId, initial.id);
  assert.deepEqual(shot(a.root, x.id, 1, 'crop'), Buffer.from(pixel.split(',')[1], 'base64'));
  assert.throws(() => shot(a.root, x.id, 1, '../project.json'));
  assert.equal(title(version(a.root, 2)).text, '手动标题');
  assert.equal(read(a.root).draft, null);
  assert.equal(read(b.root).items.length, 0);
  assert.throws(() => b.run('claim', { projectId: initial.id, id: x.id }), /不匹配/);
  assert.throws(() => b.claim(x.id), /找不到/);
  assert.deepEqual(version(a.root, 1), demo);
});

test('同一分镜的三条修改按真实路径隔离，保留无关草稿与历史证据', t => {
  const p = project(t);
  const [a, b, c] = p.submit(request, { ...request, prompt: '改轨迹' }, { ...request, prompt: '换背景' });
  const size = p.claim(a.id), route = p.claim(b.id), bg = p.claim(c.id);
  assert.throws(() => p.result(size, (title, v) => {
    title.size = 110; v.scenes[0].background = '#ff0000';
  }, { paths: ['/scenes/intro/elements/headline/size'] }), /差异不符/);
  assert.equal(read(p.root).items[0].status, 'processing');
  p.result(size, title => { title.size = 110; });
  p.result(route, (_, v) => { v.cursor.motions[1].via[0][1] = 460; });
  p.result(bg, (_, v) => { v.scenes[0].background = '#fff'; });
  assert.deepEqual(read(p.root).items[1].changes, ['/cursor/motions/glide/via']);
  p.draft('尚未保存的标题');
  p.run('accept', idOf(size));
  p.run('reject', idOf(route));
  const state = read(p.root);
  assert.equal(state.version, 2);
  assert.deepEqual(state.video, edit(demo, title => { title.size = 110; }));
  assert.equal(title(state.draft).text, '尚未保存的标题');
  assert.equal(title(state.draft).size, 110);
  assert.equal(preview(p.root, route.id).cursor.motions[1].via[0][1], 460);
  assert.deepEqual(state.items.map(i => i.status), ['accepted', 'rejected', 'ready']);
  assert.throws(() => p.run('restore', { target: 1 }), /草稿/);
  p.run('save');
  assert.equal(read(p.root).version, 3);
  assert.deepEqual(p.run('restore', { target: 1 }).video, demo);
  assert.equal(title(version(p.root, 3)).text, '尚未保存的标题');
});

test('失败、重试与迟到结果不影响其他条目，补充沿用同一标注', t => {
  const p = project(t);
  const [one, two] = p.submit(request, { ...request, prompt: '调整颜色' });
  const first = p.claim(one.id);
  assert.equal(p.claim(one.id).attempt, first.attempt);
  const retry = p.claim(one.id, true);
  const other = p.claim(two.id);
  p.run('fail', { ...idOf(other), error: '修改失败' });
  assert.equal(read(p.root).items[1].status, 'failed');
  p.result(retry, item => { item.size = 102; });
  assert.throws(() => p.result(first, item => { item.size = 101; }), /已过期/);
  const next = p.submit({ ...request, id: one.id, prompt: '再大一点' });
  assert.equal(next.length, 2);
  assert.equal(next[0].round, 2);
  assert.equal(next[0].rounds[0].status, 'ready');
  assert.equal(title(preview(p.root, one.id, 1)).size, 102);
  assert.equal(read(p.root).version, 1);
  const latest = p.claim(one.id);
  assert.notEqual(latest.batch, first.batch);
  p.result(latest, title => { title.size = 115; });
  assert.throws(() => p.run('accept', idOf(retry)), /已过期/);
  p.run('accept', idOf(latest));
  assert.equal(title(read(p.root).video).size, 115);
  assert.throws(() => p.claim(one.id, true), /待处理/);
  assert.equal(p.claim(two.id, true).status, 'processing');
});

test('同值仅记验收，正式版或未保存的手调有冲突时必须显式决定', t => {
  const p = project(t);
  const [a, b, c] = p.submit(request, request, request);
  const x = p.claim(a.id), y = p.claim(b.id), z = p.claim(c.id);
  p.draft('相同文案');
  p.run('save');
  p.result(x, t => { t.text = '相同文案'; });
  const state = p.run('accept', idOf(x));
  assert.equal(state.version, 2);
  assert.equal(state.items[0].status, 'accepted');
  p.result(y, t => { t.text = '不同文案'; });
  assert.deepEqual(read(p.root).items[1].conflicts, ['/scenes/intro/elements/headline/text']);
  assert.throws(() => p.run('accept', idOf(y)), /冲突/);
  p.run('accept', { ...idOf(y), resolve: 'local' });
  assert.equal(title(read(p.root).video).text, '相同文案');
  p.draft('另一份草稿');
  p.result(z, t => { t.text = '采用新文案'; });
  assert.throws(() => p.run('accept', idOf(z)), /冲突/);
  const merged = p.run('accept', { ...idOf(z), resolve: 'candidate' });
  assert.equal(title(merged.video).text, '采用新文案');
  assert.equal(merged.draft, null);
  assert.equal(merged.version, 3);
});

test('同值仍在草稿时需正式写入，已锁定和不可分组的修改受到保护', t => {
  const p = project(t);
  const [a, b, c] = p.submit(request, request, request);
  const x = p.claim(a.id), y = p.claim(b.id), z = p.claim(c.id);
  p.draft('草稿文案');
  p.result(x, title => { title.text = '草稿文案'; });
  const accepted = p.run('accept', idOf(x));
  assert.equal(accepted.version, 2);
  assert.equal(title(accepted.video).text, '草稿文案');
  assert.equal(accepted.draft, null);
  const group = [b.id, c.id];
  const attempts = { [c.id]: z.attempt };
  const editCustom = (_, video) => { video.scenes[0].elements.find(el => el.id === 'crane').fill = '#111'; };
  assert.throws(() => p.result(y, editCustom, { group }), /已过期/);
  p.result(y, editCustom, { group, attempts });
  assert.throws(() => p.run('accept', idOf(y)), /整组/);
  const final = p.run('accept', { ...idOf(z), group });
  assert.equal(final.version, 3);
  assert.ok(final.items.every(i => i.status === 'accepted'));
  assert.equal(title(final.video).text, '草稿文案');
  const locked = project(t, edit(demo, t => { t.locked = true; }));
  assert.throws(() => locked.draft('改动'), /锁定/);
  const guarded = locked.claim(locked.submit(request)[0].id);
  assert.throws(() => locked.result(guarded, t => { t.size = 120; }), /锁定/);
});

test('候选新增名牌仅在预览中生效，退回不会清掉原有草稿', t => {
  const p = project(t, edit(demo, (_, v) => { delete v.cursor.tag; }));
  const item = p.claim(p.submit({ ...request, prompt: '给指针加名牌' })[0].id);
  const draft = p.draft('暂不发布').draft;
  const ready = p.result(item, (_, v) => { v.cursor.tag = demo.cursor.tag; });
  assert.deepEqual(ready.items[0].changes, ['/cursor/tag']);
  assert.deepEqual(preview(p.root, item.id).cursor.tag, demo.cursor.tag);
  assert.throws(() => p.run('draft', { video: preview(p.root, item.id) }), /只能修改标题/);
  p.run('reject', idOf(item));
  const state = read(p.root);
  assert.equal(state.version, 1);
  assert.equal(state.video.cursor.tag, undefined);
  assert.deepEqual(state.draft, draft);
});

test('接受删除对象后，旧候选不能借冲突确认重新创建同名对象', t => {
  const p = project(t);
  const [a, b] = p.submit({ ...request, prompt: '删掉组件' }, { ...request, prompt: '修改组件颜色' });
  const remove = p.claim(a.id), color = p.claim(b.id);
  p.result(remove, (_, v) => {
    v.scenes[0].elements = v.scenes[0].elements.filter(e => e.id !== 'crane');
  });
  p.result(color, (_, v) => { v.scenes[0].elements.find(e => e.id === 'crane').fill = '#eee'; });
  const state = p.run('accept', idOf(remove));
  assert.match(state.items[1].error, /重新定位/);
  assert.throws(() => p.run('accept', { ...idOf(color), resolve: 'candidate' }), /重新定位/);
  assert.equal(read(p.root).version, 2);
});

test('拒绝未知格式、候选损坏、目录链接越界', t => {
  const p = project(t), q = project(t);
  symlinkSync(q.root, join(p.root, 'annotations'), 'junction');
  assert.throws(() => p.submit(request), /链接/);
  assert.equal(read(p.root).items.length, 0);
  const current = q.claim(q.submit(request)[0].id);
  const published = q.result(current, title => { title.size = 113; });
  assert.throws(() => q.claim(current.id, true), /待处理/);
  writeFileSync(join(q.root, published.items[0].resultFile), '{');
  assert.notEqual(read(q.root).items[0].status, 'ready');
  assert.throws(() => q.run('accept', idOf(current)), /不一致/);
  assert.equal(read(q.root).version, 1);
  const retry = q.claim(current.id, true);
  assert.notEqual(retry.attempt, current.attempt);
  assert.equal(retry.resultFile, undefined);
  assert.equal(q.result(retry, t => { t.size = 115; }).items[0].status, 'ready');
  const file = join(q.root, 'project.json');
  const unknown = JSON.stringify({ ...JSON.parse(readFileSync(file)), schemaVersion: 2 });
  writeFileSync(file, unknown);
  assert.throws(() => act(q.root, { type: 'save' }), /不兼容/);
  assert.equal(readFileSync(file, 'utf8'), unknown);
});

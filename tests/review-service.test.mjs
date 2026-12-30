import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { initProject } from '../workbench/review/project.mjs';
import { createReviewServer } from '../workbench/review/service.mjs';
import { act, read } from '../workbench/review/store.mjs';

async function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'review-service-'));
  const service = createReviewServer();
  t.after(async () => {
    await new Promise(resolve => {
      service.server.close(resolve);
      service.server.closeAllConnections();
    });
    rmSync(dir, { recursive: true, force: true });
  });
  const origin = await service.listen(0);
  return { dir, origin, service };
}

function post(url, data, headers = {}) {
  return fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  });
}

// Use real, published data from B. A missing thumbnail or an invalid issue ID
// would otherwise cause the stale URL to fail even without a project check.
function projectWithCandidate(dir) {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const shot = 'data:image/png;base64,' + png;
  const source = join(dir, 'source.json');
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'cover.png'), Buffer.from(png, 'base64'));
  writeFileSync(source, JSON.stringify({
    width: 320, height: 180, duration: 1, fps: 24, required: ['title'],
    assets: [{ id: 'cover', type: 'image', path: 'assets/cover.png' }],
    scenes: [{ id: 'intro', start: 0, end: 1, elements: [
      { id: 'title', type: 'title', text: '原始标题', x: 0, y: 10, w: 220, h: 60 },
      { id: 'photo', type: 'image', asset: 'cover', x: 240, y: 0, w: 80, h: 80 },
    ] }],
  }));
  const root = initProject(dir, '同名视频', source);
  const { id: projectId, version, draftRevision, video } = read(root);
  const request = {
    prompt: '修改标题', shots: { original: shot, annotated: shot },
    anchor: { sceneId: 'intro', elementId: 'title', frame: 0, time: 0, localTime: 0 },
  };
  const [{ id, batch }] = act(root, {
    type: 'submit', projectId, version, draftRevision, requests: [request],
  }).items;
  const [{ round, attempt }] = act(root, { type: 'claim', projectId, batch, id }).items;
  video.scenes[0].elements[0].text = '候选标题';
  act(root, { type: 'result', projectId, batch, id, round, attempt, video,
    paths: ['/scenes/intro/elements/title/text'], summary: '已修改标题' });
  return { root, projectId, query: 'id=' + id + '&round=' + round };
}

test('同一服务区分同名工程，目录替换后旧链接无法读取新工程的任何数据', async t => {
  const { dir, service } = await fixture(t);
  const first = initProject(dir, '同名视频');
  const second = projectWithCandidate(dir);
  const a = service.register(first);
  const b = service.register(second.root);
  assert.notEqual(a, b);
  assert.equal(service.register(first), a);
  assert.equal((await (await fetch(a + 'state')).json()).id, read(first).id);
  const routes = [
    'state', 'version?n=1', 'preview?' + second.query,
    'shot?' + second.query + '&kind=annotated', 'media?id=cover',
    'engine/player.js', 'engine/runtime.bundle.js', 'events',
  ];
  for (const route of routes) {
    const valid = await fetch(b + route);
    await valid.body.cancel(); // events is a persistent stream.
    assert.equal(valid.status, 200, route);
  }
  renameSync(first, join(dir, '备份'));
  cpSync(second.root, first, { recursive: true });
  for (const route of routes) {
    const stale = await fetch(a + route);
    assert.equal(stale.status, 400, route);
    assert.match((await stale.json()).error, /工程已替换/, route);
  }
  const reopened = service.register(first);
  assert.notEqual(reopened, a);
  assert.notEqual(reopened, b);
  for (const url of [reopened, b]) {
    assert.equal((await (await fetch(url + 'state')).json()).id, second.projectId);
  }
});

test('浏览器写入需要同源，工程注册只接受本机客户端凭证，拒绝请求不写入', async t => {
  const { dir, service, origin } = await fixture(t);
  const root = initProject(dir, '视频');
  const registration = { roots: [root] };
  const auth = { Authorization: 'Bearer ' + service.registration };
  const register = headers => post(origin + '/register', registration, headers);
  assert.equal((await register({})).status, 404);
  assert.equal((await register({ ...auth, Origin: origin })).status, 404);
  const [url] = await (await register(auth)).json();
  assert.equal(url, service.register(root));
  const before = read(root);
  const video = structuredClone(before.video);
  video.scenes[0].elements[0].text = '手动修改';
  const op = { projectId: before.id, version: before.version, draftRevision: before.draftRevision };
  const draft = { ...op, type: 'draft', video };
  for (const headers of [{}, { Origin: 'http://127.0.0.1:1' }, { Origin: 'null' }]) {
    assert.equal((await post(url + 'action', draft, headers)).status, 404);
    assert.equal((await post(url + 'export', { ...op, format: 'json' }, headers)).status, 404);
  }
  assert.deepEqual(read(root), before);
  assert.deepEqual(readdirSync(join(root, 'exports')), []);
  const allowed = await post(url + 'action', draft, { Origin: origin });
  assert.equal(allowed.status, 200);
  assert.deepEqual(read(root).draft, video);
});

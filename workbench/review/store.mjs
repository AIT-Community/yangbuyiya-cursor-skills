// project.json is the only publication pointer. Snapshots and requests are
// immutable. An interrupted writer can leave an orphan but never a partial batch.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as same } from 'node:util';
import { usesStudio } from './runtime/studio-check.mjs';
import { check } from './runtime/check.mjs';
import { bytes, digest, ensure, readJSON, transaction, write, writeJSON } from './store-io.mjs';
import { differences, diffPaths, manualPaths, checkGesture, merge } from './store-diff.mjs';

export { diffPaths };
const now = () => new Date().toISOString();
const entry = 'project.json';
const imageKinds = ['original', 'annotated', 'crop'];

function text(value, field) {
  ensure(typeof value === 'string' && value.trim(), field + '不能为空');
  return value;
}

function manifest(root) {
  const p = readJSON(root, entry);
  ensure(p?.format === 'cursor-review' && p.schemaVersion === 1 && [1,2,3].includes(p.engineVersion),
    '工程格式或运行库版本不兼容，请用原工作台打开');
  ensure(p.id && Array.isArray(p.items) && p.history?.at(-1)?.version === p.version,
    '工程索引不完整');
  return p;
}

function validate(root, video, engineVersion) {
  const { errors } = check(video, root);
  ensure(!errors.length, '工程检查未通过：' + errors.join('；'));
  ensure(!usesStudio(video) || (engineVersion===3 && !video.legacy),'请先升级工程副本再使用新手势、组合或转场');
}

function snapshot(root, p, n = p.version) {
  const meta = p.history.find(record => record.version === n);
  ensure(meta?.file?.startsWith('versions/') && meta.hash, '找不到工程版本 V' + n);
  return readJSON(root, meta.file, meta.hash);
}

export function version(root, n) {
  return snapshot(root, manifest(root), n);
}

function publish(root, p, video, label, manual, changes) {
  validate(root, video, p.engineVersion);
  const version = p.version + 1;
  const file = 'versions/v' + version + '-' + randomUUID() + '/video.json';
  const hash = writeJSON(root, file, video);
  p.history.push({ version, parent: p.version, label, at: now(), file, hash,
    manual, changes, engineVersion: p.engineVersion, schemaVersion: p.schemaVersion });
  p.version = version;
}

export function create(root, name, video, engineVersion=1) {
  return transaction(root, () => {
    ensure(!existsSync(join(root, entry)), '已有同名工程，不能覆盖');
    const p = { format: 'cursor-review', schemaVersion: 1, engineVersion,
      id: randomUUID(), name: text(name, '工程名称'), version: 0, revision: 0,
      draftRevision: 0, draft: null, history: [], items: [] };
    publish(root, p, video, '初始交付', [], []);
    writeJSON(root, entry, p);
    return state(root, p);
  });
}

function issue(p, id) {
  const item = p.items.find(i => i.id === id);
  ensure(item, '本工程中找不到该意见');
  return item;
}

function select(item, round) {
  const record = round == null ? item.rounds.at(-1) : item.rounds.find(x => x.round === round);
  ensure(record, '找不到该轮意见');
  return record;
}

function candidate(root, record) {
  ensure(record.resultFile?.startsWith('annotations/') && record.resultHash, '修改结果尚未发布');
  const result = readJSON(root, record.resultFile, record.resultHash);
  ensure(result.attempt === record.attempt && result.base === record.base &&
    result.round === record.round && result.candidateFile?.startsWith('annotations/'),
  '候选记录与当前处理尝试不符');
  return readJSON(root, result.candidateFile, result.candidateHash);
}

export function preview(root, id, round) {
  return candidate(root, select(issue(manifest(root), id), round));
}

export function shot(root, id, round, kind) {
  const record = select(issue(manifest(root), id), round);
  ensure(imageKinds.includes(kind) && record.shots?.[kind] ===
    'annotations/' + record.batch + '/' + id + '/round-' + record.round + '/' + kind + '.png',
    '找不到该参考画面');
  return bytes(root, record.shots[kind]);
}

function compare(root, p, record, current, resolve) {
  const diff = differences(snapshot(root, p, record.base), candidate(root, record));
  ensure(same(diff.map(d => d.path), record.changes), '候选与已发布的差异不一致');
  return merge(current, p.draft, p.history.at(-1).manual, diff, resolve);
}

function state(root, p) {
  const video = snapshot(root, p);
  const items = p.items.map(item => {
    const record = select(item);
    const result = { ...item, ...record };
    if (record.status === 'ready') {
      try {
        result.conflicts = compare(root, p, record, video).conflicts;
      } catch (error) {
        result.error = error.message;
        result.status = 'failed';
      }
    }
    return result;
  });
  return { ...p, items, video };
}

export function read(root) { return state(root, manifest(root)); }

function draft(root, p, video, source = 'title') {
  if (video !== null) {
    validate(root, video, p.engineVersion);
    const official = snapshot(root, p);
    if (['gesture','replace'].includes(source)) checkGesture(p.draft || official, video,source==='replace');
    // The title-only client must preserve every other edit in the visible draft.
    const previous = p.draft || official;
    if (source === 'title') for (const change of differences(previous, video)) {
      const [key, sceneId, collection, elementId, field] = change.keys;
      const scene = previous.scenes.find(s => s.id === sceneId);
      const title = scene?.elements.find(el => el.id === elementId);
      ensure(change.keys.length === 5 && key === 'scenes' && collection === 'elements'
        && field === 'text' && title?.type === 'title', '手调草稿只能修改标题文字');
      text(change.after, '标题');
    }
    if (!manualPaths(official, video).length) video = null;
  }
  if (!same(p.draft, video)) {
    p.draft = video;
    p.draftRevision++;
  }
}

function save(root, p) {
  if (p.draft === null) return;
  const paths = manualPaths(snapshot(root, p), p.draft);
  if (paths.length) {
    const manual = new Set([...p.history.at(-1).manual, ...paths]);
    publish(root, p, p.draft, '手动保存', [...manual], paths);
  }
  draft(root, p, null);
}

function validateAnchor(video, anchor) {
  const { time, frame, localTime, rect, range, sceneId, elementId, actionId } = anchor || {};
  const scene = video.scenes.find(s => s.id === sceneId);
  ensure(scene && Number.isFinite(time) && time >= scene.start && time < scene.end &&
    Number.isInteger(frame) && frame >= 0 && frame < Math.ceil(video.duration * video.fps) &&
    Math.abs(frame - time * video.fps) < 1.001 && Number.isFinite(localTime) &&
    Math.abs(localTime + scene.start - time) < 1 / video.fps, '标注分镜或时间已变化，请重新定位');
  if (elementId) ensure(scene.elements.some(el => el.id === elementId) || scene.groups?.some(g => g.id === elementId) ||
    [video.cursor?.id, video.cursor?.tag?.id].includes(elementId), '标注对象已变化，请重新定位');
  if (actionId) ensure([...(video.cursor?.motions ?? []), ...(video.cursor?.clicks ?? [])]
    .some(a => a.id === actionId), '标注动作已变化，请重新定位');
  if (rect) ensure([rect.x, rect.y, rect.w, rect.h].every(Number.isFinite) &&
    rect.x >= 0 && rect.y >= 0 && rect.w > 0 && rect.h > 0 &&
    rect.x + rect.w <= video.width + 1e-5 && rect.y + rect.h <= video.height + 1e-5,
  '标注范围超出工程画幅');
  if (range) ensure(Array.isArray(range) && range.length === 2 && range.every(Number.isFinite) &&
    range[0] >= 0 && range[0] < range[1] && range[1] <= video.duration, '标注时间区间无效');
}

function saveShots(root, dir, shots) {
  const saved = {};
  for (const kind of imageKinds) {
    const data = shots?.[kind];
    if (kind === 'crop' && !data) continue;
    ensure(typeof data === 'string' && /^data:image\/png;base64,[\w+/]+={0,2}$/.test(data),
      '缺少 PNG 参考画面：' + kind);
    const png = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
    ensure(png.length > 32 && png.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      png.subarray(-8, -4).toString() === 'IEND', '参考画面不完整：' + kind);
    saved[kind] = dir + '/' + kind + '.png';
    write(root, saved[kind], png);
  }
  return saved;
}

function submit(root, p, requests, directive='') {
  ensure(typeof directive==='string' && directive.length <= 4000, '统一要求最多 4000 个字符');
  const shared=directive.trim()?{directive: directive.trim()}:{};
  ensure(Array.isArray(requests) && requests.length, '请先添加修改意见');
  save(root, p);
  const batch = randomUUID();
  const video = snapshot(root, p);
  const ids = [];
  for (const request of requests) {
    const item = request.id ? issue(p, request.id) : { id: randomUUID(), rounds: [] };
    const previous = item.rounds.at(-1);
    ensure(!ids.includes(item.id), '一批不能重复提交同一条意见');
    if (!previous) p.items.push(item);
    else {
      ensure(['ready', 'rejected', 'accepted', 'failed'].includes(previous.status)
        && (request.round == null || request.round === previous.round), '上一轮状态已变化，请刷新');
      ensure(!previous.group?.length || previous.status !== 'ready', '请先整组接受或退回关联意见');
    }
    ids.push(item.id);
    const round = item.rounds.length + 1;
    const dir = 'annotations/' + batch + '/' + item.id + '/round-' + round;
    const anchor = request.anchor ?? previous?.anchor;
    const reference = previous?.status === 'ready' ? candidate(root, previous) : video;
    validateAnchor(reference, anchor);
    const record = {
      batch, round, base: p.version, status: 'pending', attempt: '', attempts: [],
      createdAt: now(), prompt: text(request.prompt, '意见'), anchor, ...shared,
      shots: saveShots(root, dir, request.shots), requestFile: dir + '/request.json',
    };
    const file = {
      projectId: p.id, name: p.name, id: item.id, ...record,
      width: reference.width, height: reference.height, fps: reference.fps,
      manual: p.history.at(-1).manual, baselineFile: p.history.at(-1).file,
      previous: previous && { round: previous.round, requestFile: previous.requestFile,
        resultFile: previous.resultFile, status: previous.status },
    };
    writeJSON(root, record.requestFile, file);
    item.rounds.push(record);
  }
  writeJSON(root, 'annotations/' + batch + '/index.json',
    { projectId: p.id, batch, base: p.version, ids, ...shared });
}

function claim(root, p, op) {
  const record = select(issue(p, op.id));
  if (record.status === 'processing' && !op.retry) return false;
  // A damaged candidate is shown as failed even if its publication metadata
  // still says ready. Don't let a retry replace an intact, reviewable result.
  if (op.retry && record.status === 'ready' && !record.group) {
    const current = snapshot(root, p);
    try { compare(root, p, record, current); }
    catch { record.status = 'failed'; }
  }
  ensure(record.status === 'pending' ||
    (op.retry === true && ['processing', 'failed'].includes(record.status)),
  '意见不在待处理状态，失败或被中断的意见请显式重试');
  if (record.status === 'processing') record.attempts.at(-1).status = 'interrupted';
  record.attempt = randomUUID();
  record.status = 'processing';
  for (const key of ['error', 'resultFile', 'resultHash', 'changes', 'summary']) delete record[key];
  record.attempts.push({ attempt: record.attempt, at: now(), status: 'processing' });
}

function active(record, round, attempt) {
  ensure(record.round === round && record.attempt === attempt && attempt, '轮次或处理尝试已过期');
}

function groupIds(op) {
  if (!op.group?.length) return [op.id];
  ensure(Array.isArray(op.group) && op.group.includes(op.id) &&
    new Set(op.group).size === op.group.length, '关联意见必须包含所有成员且不能重复');
  return [...op.group].sort();
}

function complete(root, p, op) {
  const first = select(issue(p, op.id));
  active(first, op.round, op.attempt);
  const ids = groupIds(op);
  const group = ids.map(id => {
    const record = select(issue(p, id));
    ensure(record.status === 'processing' && record.base === first.base &&
      record.batch === first.batch, '处理尝试已结束或关联意见不属于该批次');
    if (id !== op.id) active(record, record.round, op.attempts?.[id]);
    return record;
  });
  const failed = op.type === 'fail';
  let paths;
  if (failed) text(op.error, '失败原因');
  else {
    text(op.summary, '修改摘要');
    validate(root, op.video,p.engineVersion);
    paths = diffPaths(snapshot(root, p, first.base), op.video);
    ensure(paths.length && Array.isArray(op.paths) && same([...paths].sort(), [...op.paths].sort()),
      '候选与声明的差异不符，请核对实际路径：' + paths.join('、'));
  }
  for (const [index, record] of group.entries()) {
    const attempt = record.attempt;
    const directory = 'annotations/' + record.batch + '/' + ids[index] +
      '/round-' + record.round + '/' + attempt + '/';
    const result = { projectId: p.id, batch: record.batch, id: ids[index],
      round: record.round, attempt, base: record.base, at: now() };
    if (failed) {
      result.error = record.error = op.error;
      record.status = 'failed';
    } else {
      result.candidateFile = directory + 'candidate.json';
      result.candidateHash = writeJSON(root, result.candidateFile, op.video);
      result.summary = record.summary = op.summary;
      result.changes = record.changes = paths;
      if (ids.length > 1) result.group = record.group = ids;
      record.status = 'ready';
    }
    record.resultFile = directory + 'result.json';
    record.resultHash = writeJSON(root, record.resultFile, result);
    Object.assign(record.attempts.at(-1), {
      status: record.status, finishedAt: result.at, resultFile: record.resultFile,
    });
  }
}

function review(root, p, op) {
  const first = select(issue(p, op.id));
  active(first, op.round, op.attempt);
  const ids = groupIds(op);
  ensure(same(ids, first.group ?? [op.id]), '请明确选择整组关联意见');
  const group = ids.map(id => {
    const record = select(issue(p, id));
    ensure(record.status === 'ready' && record.batch === first.batch &&
      same(ids, record.group ?? [id]), '候选状态已变化，请重新查看');
    return record;
  });
  let conflicts = [];
  let accepted = op.type === 'accept';
  if (accepted) {
    if (group.length > 1) {
      const shared = candidate(root, first);
      for (const record of group) ensure(same(shared, candidate(root, record)), '整组候选不一致');
    }
    const current = snapshot(root, p);
    const merged = compare(root, p, first, current, op.resolve);
    conflicts = merged.conflicts;
    ensure(!conflicts.length || ['local', 'candidate'].includes(op.resolve),
      '与手动或其他修改冲突，请选择保留本地或采用候选：' + conflicts.join('、'));
    if (conflicts.length && op.resolve === 'local') {
      ensure(group.length === 1 || conflicts.length === first.changes.length,
        '依赖组不能部分合入，请整组退回或采用候选');
      accepted = conflicts.length !== first.changes.length;
    }
    const applied = diffPaths(current, merged.video);
    if (applied.length) {
      publish(root, p, merged.video, first.summary, merged.manual, applied);
      draft(root, p, merged.draft, 'merge');
    }
  }
  for (const record of group) {
    record.status = accepted ? 'accepted' : 'rejected';
    record.review = { version: p.version, at: now(), resolve: op.resolve, conflicts };
  }
}

function restorePaths(a,b) {
  // Only for two existing validated snapshots. Restoring history may also
  // cross runtime versions, lock states and explicitly replaced resources.
  if(same(a,b))return [];
  try{return manualPaths(a,b)}catch{return ['/']}
}
export function promoteCopy(root, sourceId) {
  return transaction(root,()=>{
    const p=manifest(root);
    ensure(p.id===sourceId&&!p.draft,'请先保存手调后再升级');
    ensure(!p.items.some(i=>['processing','ready'].includes(select(i).status)), '请先处理正在进行的回改或待确认结果');
    const video=snapshot(root,p);
    p.previousPlayers={};
    for(const n of [1,2]){
      const file='runtime/player-v'+n+'.js';
      if(existsSync(join(root,file)))p.previousPlayers[n]=digest(bytes(root,file));
    }
    if(video.legacy)video.legacy.fixRelease=true;
    video.runtime=3;
    p.id=randomUUID();
    p.sourceId=sourceId;
    p.engineVersion=3;
    publish(root,p,video,'升级运行库副本',p.history.at(-1).manual,['/runtime']);
    p.revision++;
    writeJSON(root,entry,p);
    return p.id;
  });
}
function update(root, p, op) {
  if (op.projectId != null) ensure(p.id === op.projectId, '工程标识不匹配，请重新打开');
  if (op.batch != null) ensure(select(issue(p, op.id)).batch === op.batch, '该意见不属于指定批次');
  // Processing can continue against its original immutable baseline while the
  // user creates a subsequent version. UI writes instead require a fresh view.
  if (op.type === 'claim') return claim(root, p, op);
  if (op.type === 'fail' || op.type === 'result') return complete(root, p, op);
  ensure(op.version === p.version && op.draftRevision === p.draftRevision,
    '工程版本或草稿已更新，请刷新后重试', 'ESTALE');
  switch (op.type) {
    case 'draft': return draft(root, p, op.video);
    case 'replace': return draft(root,p,op.video,'replace');
    case 'edit': return draft(root, p, op.video, 'gesture');
    case 'save': return save(root, p);
    case 'submit': return submit(root, p, op.requests, op.directive);
    case 'accept':
    case 'reject': return review(root, p, op);
    case 'restore': {
      ensure(!p.draft, '恢复前请先保存或放弃草稿');
      ensure(Number.isSafeInteger(op.target), '请指定要恢复的历史版本');
      const selected = snapshot(root, p, op.target);
      const source = p.history.find(record => record.version === op.target);
      ensure(source.schemaVersion === p.schemaVersion && [1, 2, 3].includes(source.engineVersion),
        '历史版本的工程格式或运行库版本不兼容，已保留当前版本');
      const n=source.engineVersion;
      const expected=p.previousPlayers?.[n] ?? (n===1 ? p.previousPlayerHash : undefined);
      if (expected) {
        const file='runtime/player-v'+n+'.js';
        ensure(existsSync(join(root,file))&&digest(bytes(root,file))===expected,'旧播放器缺失或已变化，不能切换历史运行库');
      }
      const paths = restorePaths(snapshot(root, p), selected);
      if (!paths.length) return false;
      p.engineVersion = source.engineVersion;
      return publish(root, p, selected, '恢复 V' + op.target, source.manual, paths);
    }
    default: throw Error('未知工程操作');
  }
}

export function act(root, op) {
  return transaction(root, () => {
    const p = manifest(root);
    const changed = update(root, p, op) !== false;
    if (changed) p.revision++;
    const next = state(root, p);
    if (changed) writeJSON(root, entry, p);
    return next;
  });
}

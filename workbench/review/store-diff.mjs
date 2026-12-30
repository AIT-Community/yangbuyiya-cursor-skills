import { isDeepStrictEqual as same } from 'node:util';
import { ensure } from './store-io.mjs';

// Paths are JSON pointers except that arrays of identified objects use IDs,
// never array offsets. Coordinate arrays and other unkeyed lists are atomic.
const escape = part => part.replaceAll('~', '~0').replaceAll('/', '~1');
const pointer = keys => '/' + keys.map(escape).join('/');
const keyed = items => items.every(item => typeof item?.id === 'string' && item.id);
const isObject = v => v !== null && typeof v === 'object';
const reserved = new Set(['__proto__', 'prototype', 'constructor']);

function hasLock(v) {
  return isObject(v) && (v.locked === true || Object.values(v).some(hasLock));
}

// Locking a group also protects its descendants against indirect edits.
// Unlock first, then move, reparent or bind on a separate gesture.
function protectGroups(before, after) {
  const changes=new Set()
  for (const scene of before.scenes) {
    const next=after.scenes.find(s=>s.id===scene.id)
    if(!next)continue
    const parents = s => new Map((s.groups||[]).flatMap(g=>g.members.map(k=>[k,g.id])))
    const oldParent=parents(scene), newParent=parents(next)
    const group=(s,k)=>s.groups?.find(g=>g.id===k)
    const item=(s,k)=>group(s,k) ?? s.elements.find(e=>e.id===k)
    const protectedIds=new Set()
    for(const obj of [...scene.elements,...(scene.groups||[])]) {
      let parent=oldParent.get(obj.id)
      let shielded=false
      const ancestors = new Set()
      while(parent){
        ensure(!ancestors.has(parent),'组合层级包含循环')
        ancestors.add(parent)
        if(group(scene,parent)?.locked) shielded=true
        parent=oldParent.get(parent)
      }
      if(!obj.locked && !shielded)continue
      if(shielded)ensure(same(obj,item(next,obj.id)), '请先解锁上级组合：'+obj.id)
      let key=obj.id
      while(key){
        protectedIds.add(key)
        ensure(oldParent.get(key)===newParent.get(key),'请先解锁组合或成员再更改层级：'+obj.id)
        key=oldParent.get(key)
      }
    }
    for(const id of protectedIds) changes.add(id)
  }
  if(changes.size){
    const related=v=>v.cursor?.motions?.filter(m=>m.type==='drag'&&changes.has(m.target))??[]
    ensure(same(related(before),related(after)), '请先解锁拖拽目标或组合成员')
  }
}
export function differences(before, after, manual = false) {
  protectGroups(before,after);
  return treeDiff(before,after,manual);
}

function treeDiff(before, after, manual) {
  const types = new Map(before.scenes.flatMap(s => s.elements.map(e => [e.id, e.type])));
  for (const el of after.scenes.flatMap(s => s.elements)) {
    ensure(!types.has(el.id) || types.get(el.id) === el.type,
      '已有元素不能更换类型，请为新对象分配独立标识：' + el.id);
  }
  const changes = [];
  function visit(a, b, keys, predecessor) {
    if (same(a, b)) return;
    ensure(manual || !a?.locked, '不能修改锁定的对象：' + pointer(keys));
    if (Array.isArray(a) && Array.isArray(b) && keyed(a) && keyed(b)) {
      const left = new Map(a.map(item => [item.id, item]));
      const right = new Map(b.map(item => [item.id, item]));
      ensure(left.size === a.length && right.size === b.length, '数组中存在重复的对象标识');
      const existing = [...left.keys()].filter(id => right.has(id));
      ensure(same(existing, [...right.keys()].filter(id => left.has(id))),
        '一次修改不能重排现有对象，请通过时间或层级属性调整');
      for (const [id, value] of left) {
        if (!right.has(id)) visit(value, undefined, [...keys, id]);
      }
      for (let i = 0; i < b.length; i++) {
        visit(left.get(b[i].id), b[i], [...keys, b[i].id], b[i - 1]?.id);
      }
    } else if (isObject(a) && isObject(b) && !Array.isArray(a) && !Array.isArray(b)
      && (manual || (a.type !== 'custom' && b.type !== 'custom'))) {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        ensure(!reserved.has(key), '不能修改保留字段');
        visit(Object.hasOwn(a, key) ? a[key] : undefined,
          Object.hasOwn(b, key) ? b[key] : undefined, [...keys, key]);
      }
    } else {
      const path = pointer(keys);
      ensure(keys.length && (manual || (!hasLock(a) && !hasLock(b))), '不能改动锁定的内容：' + path);
      const voice = b ?? (manual ? a : undefined);
      const generated = keys[0] === 'assets' && keys.length === 2 && (!a || !b) &&
        voice?.type === 'audio' && /^[a-f0-9]{64}$/.test(voice.sha256) &&
        (voice.id === 'voice-' + voice.sha256 || (manual && voice.id === 'music-' + voice.sha256)) &&
        voice.path === 'audio/' + voice.sha256 + '.wav';
      const replacement = manual && keys[0]==='assets' && keys.length===2 &&
        (!b || (!a && b.id==='replacement-'+b.sha256 && /^[a-f0-9]{64}$/.test(b.sha256) &&
          ['assets','audio'].some(dir=>b.path.startsWith(dir+'/'+b.sha256+'.'))));
      ensure(replacement || generated || (!['assets', 'required', 'runtime','legacy'].includes(keys[0]) && (manual || keys.at(-1) !== 'locked')),
        '不能通过回改替换工程资源或编辑约束：' + path);
      changes.push({ keys, path, before: a, after: b, predecessor });
    }
  }
  visit(before, after, []);
  return changes;
}

export const diffPaths = (before, after) => differences(before, after).map(c => c.path);
export const manualPaths = (before, after) => treeDiff(before, after, true).map(c => c.path);

// Validate the gesture against the visible draft. An unlock is a separate
// gesture, so a client cannot combine it with a silent edit of a locked layer.
export function checkGesture(previous, next, replacement=false) {
  // A separately recorded unlock authorizes the next gesture. Comparing
  // the entire draft against a locked official copy would forbid saving it.
  const list = differences(previous, next, true);
  for (const {keys, path, before, after} of list) {
    const [root, , group] = keys;
    if(root==='assets'&&!replacement) {
      const asset = after ?? before;
      ensure(asset?.id?.startsWith('voice-') || (asset?.id?.startsWith('music-') &&
        (after ? next : previous).music?.asset === asset.id), '替换素材需单独确认');
    }
    ensure(['cursor','cues','audio','narration','audioClip','assets','music','audioVolume','effectsVolume'].includes(root) ||
      (root === 'scenes' && ((group === 'elements' && keys.length >= 5) || ['groups','camera','transition'].includes(group))),
      '手调不能替换工程结构：' + path);
    let obj = previous;
    for (let i = 0; i < keys.length; i++) {
      if (obj?.locked) ensure(i === keys.length - 1 && keys[i] === 'locked' && !after,
        '请先解锁对象：' + path);
      obj = obj == null ? null : child(obj, keys[i]);
    }
    if (isObject(before) && hasLock(before)) ensure(same(before, after), '不能删除锁定对象：' + path);
  }
}

function child(obj, key) {
  if (Array.isArray(obj)) return obj.find(item => item.id === key);
  if (Object.hasOwn(obj, key)) return obj[key];
}

function locate(video, change) {
  let parent = video;
  const { keys, path } = change;
  for (const key of keys.slice(0, -1)) {
    parent = child(parent, key);
    ensure(isObject(parent), '修改对象已不存在，请重新定位：' + path);
    ensure(!parent.locked, '修改目标已锁定：' + path);
  }
  const key = keys.at(-1);
  const value = child(parent, key);
  ensure(!hasLock(value), '修改目标已锁定：' + path);
  return { parent, key, value };
}

function put(video, change) {
  const { parent, key } = locate(video, change);
  const { after, predecessor } = change;
  if (Array.isArray(parent)) {
    const index = parent.findIndex(item => item.id === key);
    if (index >= 0) parent.splice(index, 1, ...(after === undefined ? [] : [structuredClone(after)]));
    else if (after !== undefined) {
      const pos = predecessor === undefined ? -1 : parent.findIndex(item => item.id === predecessor);
      ensure(predecessor === undefined || pos >= 0, '参照对象已不存在，请重新定位');
      parent.splice(pos + 1, 0, structuredClone(after));
    }
  } else if (after === undefined) delete parent[key];
  else parent[key] = structuredClone(after);
}

// Compare published values and the visible draft separately. An unrelated
// unsaved title must survive both accepting and rejecting a candidate.
export function merge(video, draft, manual, changes, resolve) {
  const next = structuredClone(video);
  const remaining = draft && structuredClone(draft);
  const protectedPaths = new Set(manual);
  const conflicts = [];
  for (const change of changes) {
    const { path, before, after } = change;
    const official = locate(video, change).value;
    if (same(official, after)) continue;
    ensure(!before?.id || official?.id === before.id, '修改目标已被删除或替换，请重新定位：' + path);
    const local = draft ? locate(draft, change).value : official;
    const overlap = [...protectedPaths].some(p => p === path || p.startsWith(path + '/') || path.startsWith(p + '/'));
    if (!same(local, after) && (overlap || !same(official, before) || !same(local, official))) {
      conflicts.push(path);
      if (resolve !== 'candidate') continue;
    }
    put(next, change);
    if (remaining) put(remaining, change);
    if (draft && !same(local, official) && same(local, after)) protectedPaths.add(path);
    else if (overlap) {
      for (const p of protectedPaths) {
        if (p === path || p.startsWith(path + '/')) protectedPaths.delete(p);
      }
    }
  }
  // Locks can have changed since the candidate was generated.
  protectGroups(video,next);
  if(draft && remaining)protectGroups(draft,remaining);
  return {
    video: next, draft: same(next, remaining) ? null : remaining,
    manual: [...protectedPaths], conflicts,
  };
}

import type { Box, Group, Scene, Video, Visual } from './model'

export function groupById(v: Video, id: string) {
  for (const scene of v.scenes) {
    const group = scene.groups?.find((g) => g.id === id)
    if (group) return group
  }
}

export function sceneFor(v: Video, id: string) {
  return v.scenes.find((s) => s.elements.some((e) => e.id === id) || s.groups?.some((g) => g.id === id))
}

// Groups reference leaf IDs rather than copying the layer records. This keeps
// their keyframes, stable review anchors and rendering order intact.
export function parents(scene: Scene | undefined, id: string) {
  const result: Group[] = []
  while (scene?.groups?.length) {
    const parent = scene.groups.find((g) => g.members.includes(id))
    if (!parent) break
    if (result.includes(parent)) throw Error('组合不能循环引用')
    result.push(parent)
    id = parent.id
  }
  return result
}

export function leafIds(scene: Scene, id: string) {
  const order: string[] = []
  const seen = new Set<string>()
  const visit = (key: string) => {
    if (seen.has(key)) throw Error('组合内存在重复或循环引用')
    seen.add(key)
    const group = scene.groups?.find((g) => g.id === key)
    if (group) group.members.forEach(visit)
    else order.push(key)
  }
  visit(id)
  return order
}

export function inheritedLock(v: Video, id: string) {
  return parents(sceneFor(v, id), id).find((g) => g.locked)
}
export function assertEditable(scene: Scene, id: string) {
  if (parents(scene, id).some((g) => g.locked)) throw Error('请先解锁上级组合')
  const ids = leafIds(scene, id)
  for (const key of ids) {
    const el = scene.elements.find((e) => e.id === key)
    if (!el) throw Error('对象已移除，请重新选择')
    if (el.locked || parents(scene, key).some((g) => g.locked)) throw Error('请先解锁组合及其中的对象')
  }
  return ids
}

export function lockedTarget(v: Video, id: string | undefined) {
  if (!id) return false
  const scene = sceneFor(v, id)
  if (!scene) return false
  try {
    assertEditable(scene, id)
    return false
  } catch {
    return true
  }
}
export function hasDrag(v: Video, id: string, t: number) {
  const scene = sceneFor(v, id)
  if (!scene) return false
  const children = new Set(leafIds(scene, id))
  return !!v.cursor?.motions?.some(
    (m) =>
      m.type === 'drag' &&
      m.target &&
      (m.at ?? m.start) <= t &&
      leafIds(scene, m.target).some((key) => children.has(key)),
  )
}

export function createGroup(v: Video, ids: string[]) {
  const scene = sceneFor(v, ids[0])
  if (!scene || ids.length < 2 || new Set(ids).size !== ids.length) throw Error('按住 Shift 选择至少两个对象')
  const parent = parents(scene, ids[0])[0]
  for (const id of ids) {
    if (sceneFor(v, id) !== scene || parents(scene, id)[0] !== parent)
      throw Error('请选择同一层级、同一分镜的对象')
    assertEditable(scene, id)
  }
  if (parent && parent.members.length === ids.length) throw Error('这些对象已经组成一组')
  const groups = (scene.groups ??= [])
  let number = 1
  const label = () => '组合 ' + String(number).padStart(2, '0')
  while (groups.some((g) => g.name === label())) number++
  const order = (id: string) =>
    Math.min(...leafIds(scene, id).map((key) => scene.elements.findIndex((e) => e.id === key)))
  const next = {
    id: 'group-' + crypto.randomUUID(),
    name: label(),
    members: [...ids].sort((a, b) => order(a) - order(b)),
  }
  if (parent) {
    const index = parent.members.findIndex((key) => ids.includes(key))
    parent.members = parent.members.filter((key) => !ids.includes(key))
    parent.members.splice(index, 0, next.id)
  }
  groups.push(next)
  return next.id
}

export function breakGroup(v: Video, id: string) {
  const scene = sceneFor(v, id),
    group = groupById(v, id)
  if (!scene?.groups || !group) throw Error('请先选择一个组合')
  assertEditable(scene, id)
  if (
    v.cursor?.motions?.some((m) => [m.from, m.to, m.origin, m.target, m.landing].includes(id)) ||
    v.scenes.some((s) => [s.transition?.source, s.transition?.target].includes(id))
  ) {
    throw Error('此组合正在参与动画，请先在动作面板解除绑定')
  }
  const parent = parents(scene, id)[0]
  if (parent) parent.members.splice(parent.members.indexOf(id), 1, ...group.members)
  scene.groups = scene.groups.filter((g) => g !== group)
  if (!scene.groups.length) delete scene.groups
  return group.members[0]
}

export function moveTogether(v: Video, ids: string[], dx: number, dy: number, time: number) {
  const scene = sceneFor(v, ids[0])
  if (!scene) throw Error('没有可移动的对象')
  const leaves = new Set<string>()
  for (const id of ids) {
    if (sceneFor(v, id) !== scene) throw Error('请选择同一分镜的对象')
    if (hasDrag(v, id, time)) throw Error('组合中的对象已被抓取，请调整动作手柄')
    for (const key of assertEditable(scene, id)) leaves.add(key)
  }
  // Translate all keys, including keys outside the current frame. A group
  // layout edit must not flatten a child's independent animation.
  for (const el of scene.elements) {
    if (!leaves.has(el.id)) continue
    for (const axis of ['x', 'y'] as const) {
      const delta = axis === 'x' ? dx : dy
      if (Math.abs(delta) < 1e-7) continue
      const translated = (n: number) => Math.round((n + delta) * 1e4) / 1e4
      el[axis] = translated(el[axis])
      for (const key of el.keyframes?.[axis] ?? []) key.value = translated(Number(key.value))
    }
  }
}

export function bounds(items: Box[]): Box {
  const x = Math.min(...items.map((v) => v.x)),
    y = Math.min(...items.map((v) => v.y))
  return {
    x,
    y,
    w: Math.max(...items.map((v) => v.x + v.w)) - x,
    h: Math.max(...items.map((v) => v.y + v.h)) - y,
  }
}

export function hitVisual(obj: Visual, p: { x: number; y: number }) {
  const dx = p.x - obj.x - obj.w / 2,
    dy = p.y - obj.y - obj.h / 2
  const cos = Math.cos(obj.angle ?? 0),
    sin = Math.sin(obj.angle ?? 0)
  return Math.abs(cos * dx + sin * dy) <= obj.w / 2 && Math.abs(cos * dy - sin * dx) <= obj.h / 2
}

export function studioObjects(v: Video, t: number, layout: 'layers' | 'canvas' = 'layers'): Visual[] {
  const objects = window.ReviewPlayer.objects(v, t)
  const scene = v.scenes.find((s) => s.start <= t && s.end > t)
  if (!scene?.groups?.length || !window.ReviewPlayer.groupBox) return objects
  const groups: Visual[] = []
  for (const group of scene.groups) {
    const box = window.ReviewPlayer.groupBox(v, group.id, t)
    if (!box || box.x >= v.width || box.y >= v.height || box.x + box.w <= 0 || box.y + box.h <= 0) continue
    groups.push({ id: group.id, name: group.name, type: 'group', locked: group.locked, ...box })
  }
  const overlays = (item: Visual) => item.type === 'cursor' || item.type === 'tag'
  const leaves = objects.filter((item) => !overlays(item))
  const top = objects.filter(overlays)
  if (layout === 'canvas') return [...leaves, ...groups, ...top]

  // Keep nested rows adjacent beneath their parent, in front-to-back order.
  // The canvas above still uses the original paint order for hit testing.
  const items = new Map([...leaves, ...groups].map((o) => [o.id, o]))
  const tree = new Map<string, Set<string>>()
  for (const leaf of leaves.reverse()) {
    let path = ''
    const lineage = parents(scene, leaf.id)
      .reverse()
      .filter((g) => items.has(g.id))
    for (const item of [...lineage, leaf]) {
      const rows = tree.get(path) ?? new Set<string>()
      rows.add(item.id)
      tree.set(path, rows)
      path = item.id
    }
  }
  const result: Visual[] = []
  function list(key: string) {
    for (const child of tree.get(key) ?? []) {
      result.push(items.get(child)!)
      list(child)
    }
  }
  list('')
  return [...result.reverse(), ...top]
}

// A single click selects the highest group in the current scope. Double
// clicking descends exactly one level, even when a group is nested.
export function resolveTarget(scene: Scene | undefined, leaf: string, scope?: string) {
  const ancestors = parents(scene, leaf)
  const index = ancestors.findIndex((g) => g.id === scope)
  if (index < 0) return ancestors.at(-1)?.id ?? leaf
  return ancestors[index - 1]?.id ?? leaf
}

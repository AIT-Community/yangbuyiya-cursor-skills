// Check references before sampling. A group is a tree of existing leaf IDs in one scene.
// No nested payload or user-supplied renderer is executed to validate an edit.
const gestures = ['auto', 'classic', 'arrow', 'point', 'open', 'half', 'fist', 'pinch', 'direct', 'pen']
const object = (x) => x && typeof x === 'object' && !Array.isArray(x)
const text = (x) => typeof x === 'string' && x.trim() !== ''
const optional = (value, allowed) => value === undefined || allowed.includes(value)
const ownKeys = (v, allowed) => Object.keys(v).every((key) => allowed.includes(key))

export function usesStudio(video) {
  const c = video.cursor
  return !!(
    video.music ||
    video.audioVolume !== undefined ||
    video.effectsVolume !== undefined ||
    c?.gesture ||
    c?.express ||
    c?.motions?.some((m) => m.gesture || m.grip || m.effect || m.physics || m.flight || m.landing) ||
    video.scenes?.some(
      (s) => s.groups?.length || s.transition || s.elements?.some((el) => el.component === 'coast'),
    )
  )
}

export function studioMap(scenes, id, errors) {
  const groups = new Map()
  for (const scene of scenes) {
    if (scene.groups === undefined) continue
    if (!Array.isArray(scene.groups)) {
      errors.push('分镜 ' + scene.id + ' 的组合列表无效')
      continue
    }
    const parent = new Map()
    const keys = new Set(
      [...(Array.isArray(scene.elements) ? scene.elements : []), ...scene.groups].map((e) => e?.id),
    )
    for (const group of scene.groups) {
      if (!object(group)) {
        errors.push('分镜 ' + scene.id + ' 组合格式无效')
        continue
      }
      id(group.id, '组合')
      if (
        !text(group.name) ||
        !Array.isArray(group.members) ||
        group.members.length < 2 ||
        !ownKeys(group, ['id', 'name', 'members', 'locked']) ||
        ![undefined, false, true].includes(group.locked)
      ) {
        errors.push('组合 ' + group.id + ' 请指定名称和至少两个成员')
        continue
      }
      for (const key of group.members) {
        if (!text(key) || !keys.has(key)) errors.push('组合 ' + group.id + ' 的成员不在本分镜内 ' + key)
        else if (parent.has(key)) errors.push('组合成员重复 ' + key)
        else parent.set(key, group.id)
      }
      groups.set(group.id, { group, scene })
    }
    for (const key of parent.keys()) {
      let n = key
      const visited = new Set()
      while (parent.has(n)) {
        if (visited.has(n) || visited.size > 48) {
          errors.push('组合包含循环或嵌套过深 ' + key)
          break
        }
        visited.add(n)
        n = parent.get(n)
      }
    }
  }
  return groups
}

export function releaseTime(m) {
  return { move: 0.25, enter: 0.25, exit: 0, throw: 0.55, discard: 0.36, snap: 0.28 }[m.effect ?? 'move'] ?? 0
}

// Use the untransformed layers: an earlier exit can hide a whole group even
// though each leaf's declared interval still covers this cut. Drags cannot
// overlap the transition, so only opacity keys can hide a leaf in between.
export function sharedElements(video, scene, duration, before, player, api) {
  const start = before ? scene.end - duration / 2 : scene.start
  const end = before ? scene.end : scene.start + duration / 2
  const first = player.eventTime(start, video.fps)
  const last = (Math.ceil(end * video.fps - 1e-8) - 1) / video.fps
  const visible = (t) => new Set(player.frame(video, t, api).scene?.elements.map((el) => el.id))
  const initial = visible(first)
  const final = first === last ? initial : visible(last)
  return scene.elements.filter((el) => {
    if ((el.start ?? scene.start) > start + 1e-8 || (el.end ?? scene.end) < end - 1e-8) return false
    if (!initial.has(el.id) || !final.has(el.id)) return false
    return !el.keyframes?.opacity?.some(({ time, value }) => {
      const t = player.eventTime(time, video.fps)
      return value === 0 && t > first && t < last && player.sampleElement(el, t).opacity === 0
    })
  })
}

export function checkStudio(video, scenes, elements, groups, errors, player, api) {
  const c = video.cursor
  if (c && (!optional(c.gesture, gestures) || !optional(c.express, ['subtle', 'natural', 'lively'])))
    errors.push('鼠标手势或表现强度无效')
  if (errors.length) return
  const spans = []
  const shared = []
  let previousEnd = -Infinity
  for (const [i, scene] of scenes.entries()) {
    const tr = scene.transition
    if (tr === undefined) continue
    const next = scenes[i + 1],
      label = '分镜 ' + scene.id + ' 的转场'
    if (
      !object(tr) ||
      !['slide', 'reveal', 'card', 'throw', 'cover', 'shared'].includes(tr.type) ||
      !['left', 'right', 'up', 'down'].includes(tr.direction) ||
      typeof tr.guide !== 'boolean' ||
      !ownKeys(tr, ['type', 'direction', 'duration', 'guide', 'source', 'target']) ||
      (tr.guide && !c) ||
      video.legacy
    ) {
      errors.push(label + ' 类型、方向或引导手势无效')
      continue
    }
    const start = scene.end - tr.duration / 2,
      end = scene.end + tr.duration / 2
    if (
      !next ||
      Math.abs(next.start - scene.end) > 1e-8 ||
      !Number.isFinite(tr.duration) ||
      tr.duration < 2 / video.fps - 1e-8 ||
      start < scene.start - 1e-8 ||
      end > next.end + 1e-8 ||
      start < previousEnd - 1e-8
    ) {
      errors.push(label + ' 需要相邻分镜且时长至少两帧，不能越界或重叠')
      continue
    }
    if (tr.type === 'shared') shared.push({ scene, next, tr, label })
    else if (tr.source !== undefined || tr.target !== undefined)
      errors.push(label + ' 仅共享转场指定来源与目标')
    spans.push({ start, end, label })
    previousEnd = end
  }
  if (errors.length) return
  const children = (key) => (groups.has(key) ? groups.get(key).group.members.flatMap(children) : [key])
  for (const m of Array.isArray(c?.motions) ? c.motions : []) {
    if (!object(m)) continue
    const label = '动作 ' + m.id
    if (!optional(m.gesture, gestures) || (m.name !== undefined && !text(m.name)))
      errors.push(label + ' 手势或名称无效')
    if (m.type !== 'drag') {
      if (m.grip || m.effect || m.physics || m.flight || m.landing)
        errors.push(label + ' 只有拖拽可设置抓取参数')
      continue
    }
    const span = player.motionRange(m)
    const release = releaseTime(m)
    if (spans.some((r) => span.end + release > r.start + 1e-8 && span.start < r.end - 1e-8))
      errors.push(label + ' 拖拽与转场冲突，请缩短时长或移开动作')
    if (
      !optional(m.effect, ['move', 'enter', 'exit', 'throw', 'discard', 'snap']) ||
      !optional(m.physics, ['rigid', 'elastic', 'swing']) ||
      !optional(m.flight, ['straight', 'arc', 'spin'])
    )
      errors.push(label + ' 拖拽参数无效')
    if (m.grip === undefined && !m.effect && !m.physics && !m.landing && !m.flight && !groups.has(m.target))
      continue
    if (
      !Array.isArray(m.grip) ||
      m.grip.length !== 2 ||
      !m.grip.every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
    )
      errors.push(label + ' 抓取位置需为两个 0 到 1 的相对坐标')
    const target = elements.get(m.target) ?? groups.get(m.target)
    if (!target) {
      errors.push(label + ' 未找到拖拽目标')
      continue
    }
    const leaf = children(m.target)
    if (
      leaf.includes(m.to) ||
      !leaf.some((id) => {
        const e = elements.get(id)
        return e && e.span.start <= span.start + 1e-8 && e.span.end >= span.end - 1e-8
      })
    )
      errors.push(label + ' 拖拽目标在动作中不可见或循环绑定')
    if (m.landing !== undefined) {
      const dest = elements.get(m.landing)
      if (
        !['snap', 'discard'].includes(m.effect) ||
        !dest ||
        dest.scene !== target.scene ||
        leaf.includes(m.landing) ||
        dest.span.start > span.end ||
        dest.span.end <= span.end
      )
        errors.push(label + ' 吸附或丢弃目标无效')
    }
  }
  for (const click of Array.isArray(c?.clicks) ? c.clicks : []) {
    if (!object(click)) continue
    if (click.name !== undefined && !text(click.name)) errors.push('点击事件名称无效')
    const t = player.eventTime(click.at, video.fps)
    if (spans.some((r) => t >= r.start - 1e-8 && t < r.end - 1e-8))
      errors.push('点击 ' + click.id + ' 与转场冲突，请缩短转场或移动点击')
  }
  if (errors.length) return
  try {
    for (const { scene, next, tr, label } of shared) {
      if (
        !sharedElements(video, scene, tr.duration, true, player, api).some((el) => el.id === tr.source) ||
        !sharedElements(video, next, tr.duration, false, player, api).some((el) => el.id === tr.target)
      )
        errors.push(label + ' 共享元素需要在交界两侧持续可见')
    }
  } catch (error) {
    errors.push('共享转场采样失败：' + error.message)
  }
}

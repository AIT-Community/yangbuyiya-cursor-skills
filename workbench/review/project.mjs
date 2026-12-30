import { existsSync, copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, isAbsolute, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { create, read } from './store.mjs'
import { usesStudio } from './runtime/studio-check.mjs'
import { check, checksum } from './runtime/check.mjs'

export const here = dirname(fileURLToPath(import.meta.url))
export const scripts = {
  'runtime.bundle.js': join(here, '../runtime.bundle.js'),
  'motion.js': join(here, '../motion.js'),
  'scene.js': join(here, '../scene.js'),
  'player.js': join(here, 'runtime/player.js'),
  'hands.js': join(here, 'runtime/hands.js'),
}
export function scriptNames(video, version = 3, hands = true) {
  return video?.legacy
    ? ['runtime.bundle.js', 'motion.js', 'scene.js', 'player.js']
    : ['runtime.bundle.js', ...(version === 3 && hands ? ['hands.js'] : []), 'player.js']
}
export const players = { 1: 'player-v1.js', 2: 'player-v2.js', 3: 'player.js' }
function playerVersion(bytes) {
  for (const [n, file] of Object.entries(players))
    if (bytes.equals(readFileSync(join(here, 'runtime', file)))) return Number(n)
  throw Error('运行库版本不匹配，请恢复原始工程及对应工作台')
}
function runtimeManifest(root) {
  const file = 'runtime/manifest.json'
  return existsSync(join(root, file)) ? json(inside(root, file)) : undefined
}
// Explicit version numbers only occur after an upgrade. The unnumbered
// snapshots keep their original engine even after multiple copy-upgrades.
function resolvePlayer(root, video) {
  const base = readFileSync(inside(root, 'runtime/player.js'))
  const current = playerVersion(base)
  const manifest = runtimeManifest(root)
  const fallback =
    manifest?.fallback ?? (manifest?.dual || existsSync(join(root, 'runtime/player-v1.js')) ? 1 : current)
  const version = video?.runtime ?? fallback
  if (
    ![1, 2, 3].includes(version) ||
    version > current ||
    ![1, 2, 3].includes(fallback) ||
    fallback > current
  )
    throw Error('不支持此快照的运行库版本')
  if (version === current) return { version, current, fallback, bytes: base }
  const file = 'runtime/' + players[version]
  if (!existsSync(join(root, file))) throw Error('历史播放器缺失，先恢复 ' + file)
  const bytes = readFileSync(inside(root, file))
  if (playerVersion(bytes) !== version) throw Error('历史播放器与原版不一致')
  return { version, current, fallback, bytes }
}
export const json = (file) => JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
export { checksum }

export function inside(root, path) {
  const file = realpathSync(resolve(root, path))
  const rel = relative(realpathSync(root), file)
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw Error('资源超出工程范围')
  return file
}

// The browser never executes arbitrary scripts from an imported project.
export function trustedScript(root, name, video) {
  if (name === 'player.js' && video) return resolvePlayer(root, video).bytes
  if (!Object.hasOwn(scripts, name)) throw Error('未知运行库')
  const bytes = readFileSync(inside(root, join('runtime', name)))
  if (name === 'player.js') {
    playerVersion(bytes)
    return bytes
  }
  if (!bytes.equals(readFileSync(scripts[name]))) throw Error('运行库版本不匹配，请恢复原始工程及对应工作台')
  return bytes
}
export function assetPath(root, path) {
  if (
    typeof path !== 'string' ||
    !/^(assets|audio)\/[^\\:]+$/.test(path) ||
    path.split('/').some((s) => !s || s === '.' || s === '..')
  )
    throw Error('素材应在 assets/ 或 audio/ 目录内')
  const [base, ...parts] = path.split('/')
  return inside(inside(root, base), parts.join('/'))
}

export function runtimeInfo(root, video) {
  const manifest = runtimeManifest(root)
  if (manifest && (manifest.api !== 1 || !['full', 'cursor', 'draw'].includes(manifest.mode)))
    throw Error('运行库接口不兼容，工程已保护。请恢复原工作台和对应运行库')
  const { version, current, fallback } = resolvePlayer(root, video)
  const names = scriptNames(video, version, !!manifest || existsSync(join(root, 'runtime/hands.js')))
  for (const name of names) if (name !== 'player.js') trustedScript(root, name, video)
  if (usesStudio(video) && (version < 3 || !names.includes('hands.js')))
    throw Error('此工程需要新版手势和转场运行库，请先升级副本')
  const old = version === 1
  const mode = video.legacy ? 'draw' : old ? 'v1' : manifest?.mode || 'full'
  return {
    names,
    mode,
    version,
    current,
    fallback,
    studio: version === 3 && names.includes('hands.js') && !video.legacy,
    edit: mode === 'full' || mode === 'cursor',
    cursorOnly: mode === 'cursor',
    old,
    dual: current !== fallback || current < 3,
    canUpgrade: video.legacy ? !video.legacy.fixRelease : version < 3 && (old || mode === 'full'),
  }
}
// Check the selected snapshot before creating any new media, including a CLI voice preview.
export function requireFullEdit(root, video) {
  if (runtimeInfo(root, video).mode !== 'full')
    throw Error('替换素材或生成配音需要完整编辑权限，请使用支持完整编辑的工程版本')
}

export function inspect(root, video = read(root).video) {
  const result = check(video, root, { requireDigest: true })
  try {
    runtimeInfo(root, video)
  } catch (e) {
    result.errors.push(e.message)
  }
  return { ...result, ok: result.errors.length === 0 }
}

export function initProject(parent, name, file) {
  if (
    !name?.trim() ||
    /[<>:"/\\|?*\x00-\x1F]|[. ]$/.test(name) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)
  )
    throw Error('请使用有效的视频名称')
  const src = resolve(file || join(here, 'runtime/demo.json'))
  const video = json(src)
  // A JSON import starts a fresh lineage, never a reference into someone else's runtime directory.
  delete video.runtime
  video.assets ??= []
  if (!Array.isArray(video.scenes) || !video.scenes.length)
    throw Error('请提供分镜工程，旧版 JSON 请使用原轨迹工作台')
  const report = check(video, dirname(src))
  if (report.errors.length) throw Error(report.errors.join('\n'))
  const materials = (video.assets || []).map((a) => {
    const bytes = readFileSync(assetPath(dirname(src), a.path))
    a.sha256 ??= checksum(bytes)
    return { path: a.path, bytes }
  })
  mkdirSync(parent, { recursive: true })
  let root
  for (let n = 1; ; n++) {
    root = resolve(parent, n === 1 ? name : name + ' (' + n + ')')
    try {
      mkdirSync(root)
      break
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
  }
  for (const dir of ['runtime', 'assets', 'exports']) mkdirSync(join(root, dir))
  for (const key of scriptNames(video)) copyFileSync(scripts[key], join(root, 'runtime', key))
  writeFileSync(
    join(root, 'runtime/manifest.json'),
    JSON.stringify(
      { api: 1, version: 3, mode: video.legacy ? 'draw' : 'full', scripts: scriptNames(video) },
      null,
      2,
    ),
    { flag: 'wx' },
  )
  for (const a of materials) {
    const dest = join(root, a.path)
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, a.bytes, { flag: 'wx' })
  }
  create(root, name, video, 3)
  return realpathSync(root)
}

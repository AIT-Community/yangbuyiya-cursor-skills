import {
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { inspect, runtimeInfo, scriptNames, scripts } from './project.mjs'
import { read, promoteCopy } from './store.mjs'
import { transaction, ensure } from './store-io.mjs'

// The original project and its runtime are never switched in place.
// The sibling folder becomes visible only after publication and validation.
export function upgradeProject(dir, { apply = false, projectId, revision } = {}) {
  const root = realpathSync(dir)
  const parent = dirname(root)
  const state = read(root)
  const info = runtimeInfo(root, state.video)
  ensure(info.canUpgrade, '当前工程无需升级或缺少受支持的升级路径')
  const report = inspect(root, state.video)
  ensure(report.ok, report.errors.join('、'))
  const plan = {
    projectId: state.id,
    revision: state.revision,
    version: state.version,
    from: info.version,
    to: 3,
    change: state.video.legacy ? '按真实松手时刻切回箭头' : '在副本中启用鼠标手势、组拖拽、运镜和场景转场',
  }
  if (!apply) return plan
  ensure(
    (!projectId || state.id === projectId) && (revision == null || state.revision === revision),
    '工程已变更，请重新预览',
  )
  const temp = mkdtempSync(join(parent, '.upgrade-'))
  try {
    transaction(root, () => {
      const latest = read(root)
      ensure(latest.id === state.id && latest.revision === state.revision, '工程已更新，请重试')
      for (const key of [
        'project.json',
        'runtime',
        'versions',
        'annotations',
        'assets',
        'audio',
        'legacy-source',
      ]) {
        const path = join(root, key)
        if (existsSync(path))
          cpSync(path, join(temp, key), {
            recursive: true,
            force: false,
            errorOnExist: true,
            filter: (file) => {
              ensure(!lstatSync(file).isSymbolicLink(), '工程包含外部链接，请先核对')
              return true
            },
          })
      }
    })
    const runtime = join(temp, 'runtime')
    if (info.current < 3) {
      const archive = join(runtime, 'player-v' + info.current + '.js')
      ensure(!existsSync(archive), '副本内已有同名历史播放器，请先核对')
      renameSync(join(runtime, 'player.js'), archive)
    }
    if (!state.video.legacy) writeFileSync(join(runtime, 'hands.js'), readFileSync(scripts['hands.js']))
    writeFileSync(join(runtime, 'player.js'), readFileSync(scripts['player.js']))
    writeFileSync(
      join(runtime, 'manifest.json'),
      JSON.stringify({
        version: 3,
        api: 1,
        fallback: info.fallback,
        mode: state.video.legacy ? 'draw' : 'full',
        scripts: scriptNames(state.video),
      }),
    )
    promoteCopy(temp, state.id)
    const next = read(temp)
    ensure(inspect(temp, next.video).ok && !runtimeInfo(temp, next.video).old, '副本未通过运行检查')
    const base = join(parent, basename(root) + ' · 升级版')
    let dest = base
    for (let i = 2; existsSync(dest); i++) dest = base + ' (' + i + ')'
    renameSync(temp, dest)
    return { ...plan, root: dest, version: next.version, projectId: next.id }
  } finally {
    if (dirname(temp) === parent && existsSync(temp))
      rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}

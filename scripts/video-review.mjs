#!/usr/bin/env node
import { markRunning } from './review-install.mjs'
import { prepareVoice } from '../workbench/review/voice.mjs'
import { relink } from '../workbench/review/relink.mjs'
import { migrateLegacy } from '../workbench/review/legacy.mjs'
import { upgradeProject } from '../workbench/review/upgrade.mjs'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { resolve, join } from 'node:path'
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { initProject, inspect, json } from '../workbench/review/project.mjs'
import { act, read, diffPaths, version, preview } from '../workbench/review/store.mjs'
import { openProjects } from '../workbench/review/service.mjs'
import { exportVideo } from '../workbench/review/export.mjs'

const usage = [
  'migrate 旧工程路径 名称 [--root 父目录] [--draft 草稿.json] [--audio 音频] [--fix-release]   导入独立副本',
  'upgrade 工程目录 [--apply]                      预检或创建升级副本',
  'relink 工程目录 [素材目录] [--apply]            按内容核对或找回原件',
  'voice 工程目录 配音参数.json [--base 版本]       生成试听，输出候选内容及字幕差异',
  'new 视频名 [--root 工程父目录] [--source 场景.json | --studio]    从分镜、动效样片或旧版折光示例新建',
  'open 工程目录 [更多目录...] [--port 4732]           启动或复用本地服务',
  'check 工程目录                                    核对交付能力和素材',
  'pending [工程目录] [--project ID --batch ID]        查阅唯一待办批次',
  'claim 工程目录 意见ID [--retry]                    开始处理，取得基线和尝试编号',
  'diff 工程目录 意见ID 候选.json                     核对实际改动路径',
  'result 工程目录 意见ID 结果.json                   提交候选和声明的路径',
  'fail 工程目录 意见ID 结果.json                     记录本次失败及原因',
  'export 工程目录 mp4|html|png|json|srt|wav          导出当前确认版本',
].join('\n')
function print(value) {
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2))
}

async function run() {
  const str = { type: 'string' }
  const {
    positionals: [cmd, dir, id, file, ...extra],
    values: opts,
  } = parseArgs({
    allowPositionals: true,
    options: {
      root: str,
      source: str,
      studio: { type: 'boolean' },
      draft: str,
      audio: str,
      base: str,
      'fix-release': { type: 'boolean' },
      apply: { type: 'boolean' },
      port: str,
      project: str,
      batch: str,
      retry: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (!cmd || opts.help) return print(usage)
  if (cmd === 'new') {
    if (opts.studio && opts.source) throw Error('--studio 与 --source 只能选择一个')
    const scene = opts.studio
      ? fileURLToPath(new URL('../workbench/review/runtime/studio.json', import.meta.url))
      : opts.source
    return print(initProject(resolve(opts.root || 'videos'), dir, scene))
  }
  if (cmd === 'pending' && !dir) {
    const parent = resolve(opts.root || 'videos')
    const possible = readdirSync(parent, { withFileTypes: true }).filter(
      (d) => d.isDirectory() && existsSync(join(parent, d.name, 'project.json')),
    )
    const targets = possible
      .map((d) => join(parent, d.name))
      .filter((root) => {
        const s = read(root)
        return (
          (!opts.project || s.id === opts.project) &&
          s.items.some(
            (i) =>
              ['pending', 'processing', 'failed'].includes(i.status) &&
              (!opts.batch || i.batch === opts.batch),
          )
        )
      })
    if (targets.length !== 1) throw Error('无法唯一确定工程，请使用工作台复制的工程路径和批次。')
    return pending(targets[0], opts)
  }
  if (!dir) throw Error(usage)
  if (cmd === 'migrate')
    return print(
      migrateLegacy(resolve(opts.root || 'videos'), id || '旧版示例', dir, {
        audio: opts.audio,
        draft: opts.draft,
        fixRelease: !!opts['fix-release'],
      }),
    )
  if (cmd === 'open') {
    const port = Number(opts.port || 4732)
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('端口无效')
    return print(
      (
        await openProjects(
          [dir, id, file, ...extra].filter(Boolean).map((f) => realpathSync(f)),
          port,
          !opts.port,
        )
      ).join('\n'),
    )
  }
  const root = realpathSync(dir)
  const state = read(root)
  if (opts.project && state.id !== opts.project) throw Error('工程标识不匹配')
  if (cmd === 'upgrade')
    return print(upgradeProject(root, { apply: !!opts.apply, projectId: state.id, revision: state.revision }))
  if (cmd === 'relink') return print(relink(root, state.video, id, { apply: !!opts.apply }))
  if (cmd === 'voice')
    return print(
      await prepareVoice(root, opts.base ? version(root, Number(opts.base)) : state.video, json(id)),
    )
  if (cmd === 'check') {
    const report = inspect(root, state.video)
    print({ projectId: state.id, version: state.version, ...report })
    if (!report.ok) process.exitCode = 1
    return
  }
  if (cmd === 'export') {
    const report = inspect(root, state.video)
    if (!report.ok) throw Error(report.errors.join('\n'))
    return print(
      await exportVideo(root, state.video, {
        format: id,
        name: state.name,
        version: state.version,
        preview: false,
        time: 0,
      }),
    )
  }
  if (cmd === 'pending') return pending(root, opts)
  const item = state.items.find((i) => i.id === id)
  if (!item || (opts.batch && item.batch !== opts.batch)) throw Error('未找到该意见或批次不匹配')
  const op = { id, type: cmd, projectId: state.id, batch: item.batch }
  if (cmd === 'claim') {
    const result = act(root, { ...op, retry: opts.retry === true }).items.find((i) => i.id === id)
    const prior = result.rounds?.find((r) => r.round === result.round - 1)
    const baseline = version(root, result.base)
    let previous
    if (prior?.summary)
      try {
        previous = preview(root, id, prior.round)
      } catch {
        /* previous attempt may have failed */
      }
    return print({ root, projectId: state.id, ...result, baseline, previous })
  }
  if (cmd === 'diff') return print(diffPaths(version(root, item.base), json(file)))
  if (cmd === 'result' || cmd === 'fail') {
    const { projectId, batch, round, attempt, summary, paths, video, error, attempts, group } = json(file)
    if (projectId !== state.id || batch !== item.batch) throw Error('结果需要匹配的 projectId 和 batch')
    const result = act(root, { ...op, batch, round, attempt, summary, paths, video, error, attempts, group })
    return print(result.items.find((i) => i.id === id))
  }
  throw Error(usage)
}
function pending(root, opts) {
  const s = read(root)
  const items = s.items.filter(
    (i) => ['pending', 'processing', 'failed'].includes(i.status) && (!opts.batch || i.batch === opts.batch),
  )
  if (new Set(items.map((i) => i.batch)).size > 1) throw Error('发现多批意见，请指定 --batch，未执行任何修改')
  print({ root, projectId: s.id, name: s.name, version: s.version, items })
}
markRunning()
run().catch((e) => {
  console.error(e.message)
  process.exitCode = 1
})

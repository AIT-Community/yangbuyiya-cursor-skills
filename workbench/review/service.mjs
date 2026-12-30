import { startExport, publicJob } from './jobs.mjs'
import { findMissing, relink, adoptReplacement, prepareMusic } from './relink.mjs'
import { upgradeProject } from './upgrade.mjs'
import { createServer } from 'node:http'
import {
  createReadStream,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
  unlinkSync,
  watchFile,
  unwatchFile,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir, userInfo } from 'node:os'
import { join, basename, extname } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { read, act, preview, version, shot } from './store.mjs'
import {
  here,
  players,
  runtimeInfo,
  assetPath,
  checksum,
  inspect,
  inside,
  trustedScript,
} from './project.mjs'
import { exportVideo } from './export.mjs'
import { prepareVoice, voiceFile } from './voice.mjs'

const host = '127.0.0.1'
const types = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.html': 'text/html',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.mp4': 'video/mp4',
  '.srt': 'application/x-subrip',
}
const token = () => randomBytes(24).toString('hex')
Object.assign(types, {
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
})
const uiActions = new Set(['edit', 'draft', 'save', 'submit', 'accept', 'reject', 'restore'])
const addressFile = (port) =>
  join(tmpdir(), 'yangbuyiya-' + checksum(userInfo().homedir).slice(0, 16) + '-' + port + '.key')

async function receive(req) {
  if (!req.headers['content-type']?.startsWith('application/json')) throw Error('仅支持 JSON 请求')
  const bytes = []
  let length = 0
  for await (const part of req) {
    length += part.length
    if (length > 64 * 1024 * 1024) throw Error('本批截图过大，请分批提交')
    bytes.push(part)
  }
  return JSON.parse(Buffer.concat(bytes).toString())
}

// An already open generation must not accept projects that it cannot
// interpret. This signature is public and contains no file-system paths.
function buildSignature() {
  const parts = [
    'service.mjs',
    'project.mjs',
    'store.mjs',
    'store-diff.mjs',
    'relink.mjs',
    'upgrade.mjs',
    'voice.mjs',
    'runtime/check.mjs',
    'runtime/studio-check.mjs',
    'runtime/player.js',
    'runtime/hands.js',
    'runtime/mix.mjs',
    'export-audio.mjs',
    'export-clips.mjs',
    'export-player.mjs',
    'export-media.mjs',
    'export.mjs',
    'dist/index.html',
  ]
  return checksum(Buffer.concat(parts.map((file) => readFileSync(join(here, file)))))
}
export function createReviewServer() {
  const registration = token()
  const projects = new Map()
  const signature = buildSignature()
  let origin
  function register(dir) {
    const root = realpathSync(dir)
    const { id } = read(root)
    for (const [key, item] of projects)
      if (item.root === root && item.id === id) return origin + '/p/' + key + '/'
    const key = token()
    const clients = new Set()
    const file = join(root, 'project.json')
    const notify = () => {
      for (const res of clients) res.write('data: refresh\n\n')
    }
    projects.set(key, { root, id, file, notify, clients })
    return origin + '/p/' + key + '/'
  }

  async function route(req, res) {
    const { pathname, searchParams: q } = new URL(req.url, origin)
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:",
    )
    const send = (data, type = 'application/json') => {
      res.setHeader('Content-Type', type)
      res.end(type === 'application/json' ? JSON.stringify(data) : data)
    }
    const deny = () => {
      res.statusCode = 404
      send({ error: '工作台地址无效，请从工程重新打开' })
    }
    if ('http://' + req.headers.host !== origin || (req.headers.origin && req.headers.origin !== origin))
      return deny()
    if (pathname === '/review-build' && req.method === 'GET') return send({ signature })
    if (
      pathname === '/register' &&
      req.method === 'POST' &&
      !req.headers.origin &&
      req.headers.authorization === 'Bearer ' + registration
    ) {
      const { roots } = await receive(req)
      return send(roots.map(register))
    }
    const [, key, path] = pathname.match(/^\/p\/([a-f0-9]{48})\/(.*)$/) || []
    const session = projects.get(key)
    if (!session) return deny()
    const { root, id, clients, notify, file } = session
    function describe(s) {
      const checks = inspect(root, s.video)
      return {
        ...s,
        root,
        checks,
        missing: checks.ok ? [] : findMissing(root, s.video),
        job: publicJob([...(session.jobs?.values() || [])].at(-1)),
        capabilities: runtimeInfo(root, s.video),
      }
    }
    function attachment(out) {
      const safe = inside(join(root, 'exports'), out)
      res.setHeader('Content-Type', types[extname(safe)] || 'application/octet-stream')
      res.setHeader(
        'Content-Disposition',
        "attachment; filename*=UTF-8''" + encodeURIComponent(basename(safe)),
      )
      res.setHeader('Content-Length', statSync(safe).size)
      return pipeline(createReadStream(safe), res)
    }
    if (req.method === 'GET') {
      if (!path) return send(readFileSync(join(here, 'dist/index.html')), 'text/html; charset=utf-8')
      if (/^assets\/[\w.-]+\.(js|css)$/.test(path))
        return send(readFileSync(join(here, 'dist', path)), types[extname(path)])
      const s = read(root)
      if (s.id !== id) throw Error('工程已替换，请重新打开')
      if (path === 'job') {
        const job = session.jobs?.get(q.get('id'))
        if (!job) throw Error('导出任务已过期，请检查工程 exports 目录')
        if (q.has('download') && job.status === 'done') return attachment(job.output)
        return send(publicJob(job))
      }
      // Comparison and upgrade previews use only bundled, identified renderers.
      const renderer = /^renderer-([123])\.js$/.exec(path)
      if (renderer || path === 'studio-hands.js') {
        runtimeInfo(root, s.video)
        return send(
          readFileSync(join(here, 'runtime', renderer ? players[renderer[1]] : 'hands.js')),
          'text/javascript',
        )
      }
      if (path === 'runtime') return send(runtimeInfo(root, s.video))
      if (path.startsWith('engine/')) return send(trustedScript(root, path.slice(7)), 'text/javascript')
      if (path === 'events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', Connection: 'keep-alive' })
        res.write('data: refresh\n\n')
        if (!clients.size) watchFile(file, { persistent: false, interval: 400 }, notify)
        clients.add(res)
        res.on('close', () => {
          clients.delete(res)
          if (!clients.size) unwatchFile(file, notify)
        })
        return
      }
      if (path === 'shot')
        return send(shot(root, q.get('id'), Number(q.get('round')), q.get('kind')), 'image/png')
      if (path === 'state') {
        return send(describe(s))
      }
      if (path === 'version') {
        const archived = version(root, Number(q.get('n')))
        runtimeInfo(root, archived)
        return send(archived)
      }
      if (path === 'preview') return send(preview(root, q.get('id'), Number(q.get('round'))))
      if (path === 'media') {
        const key = q.get('id')
        let a = s.video.assets?.find((a) => a.id === key) || s.draft?.assets?.find((a) => a.id === key)
        // Asset IDs are immutable. Replacements have a new content-based ID,
        // while undo and historical previews may reference an archived ID.
        if (!a && !key?.startsWith('voice-')) {
          for (const h of [...s.history].reverse().slice(1)) {
            a = version(root, h.version).assets?.find((item) => item.id === key)
            if (a) break
          }
        }
        if (!a && key?.startsWith('voice-')) {
          const wav = voiceFile(root, key)
          if (wav) return send(wav, 'audio/wav')
        }
        if (!a) return deny()
        const f = assetPath(root, a.path)
        const type = types[extname(f).toLowerCase()]
        const content = readFileSync(f)
        if (!/^(image|audio|video)\//.test(type) || checksum(content) !== a.sha256)
          throw Error('素材已变化或不受支持')
        if (!type.startsWith('image/')) {
          res.setHeader('Accept-Ranges', 'bytes')
          const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '')
          if (range) {
            const from = Number(range[1]),
              to = range[2] ? Math.min(Number(range[2]), content.length - 1) : content.length - 1
            if (from > to) {
              res.statusCode = 416
              res.setHeader('Content-Range', 'bytes */' + content.length)
              return res.end()
            }
            res.statusCode = 206
            res.setHeader('Content-Range', 'bytes ' + from + '-' + to + '/' + content.length)
            return send(content.subarray(from, to + 1), type)
          }
        }
        return send(content, type)
      }
    }
    if (req.method === 'POST' && req.headers.origin === origin) {
      const op = await receive(req)
      if (op.projectId !== id) throw Error('工程标识已更改，请重新打开')
      if (['upgrade', 'relink', 'replace'].includes(path)) {
        const s = read(root)
        if (s.id !== id || op.revision !== s.revision) throw Error('工程已变化，请刷新检查')
        if (path === 'upgrade') {
          if (op.apply !== true) throw Error('请先对比并确认升级')
          const next = upgradeProject(root, { apply: true, projectId: id, revision: s.revision })
          return send({ url: register(next.root) })
        }
        if (path === 'relink') {
          if (
            !Array.isArray(op.files) ||
            op.files.some((f) => typeof f?.name !== 'string' || typeof f.data !== 'string')
          )
            throw Error('请选择素材文件')
          return send(relink(root, s.video, op.files, { apply: op.apply === true }))
        }
        if (op.apply !== true || typeof op.file?.data !== 'string') throw Error('请先确认替换素材')
        const video = adoptReplacement(root, s.draft || s.video, op.id, op.file)
        return send(
          describe(
            act(root, {
              type: 'replace',
              video,
              projectId: id,
              version: s.version,
              draftRevision: s.draftRevision,
            }),
          ),
        )
      }
      if (path === 'music') {
        const s = read(root)
        if (s.id !== id || s.version !== op.version || s.draftRevision !== op.draftRevision)
          throw Error('工程已更新，请重新选择配乐')
        return send({ video: prepareMusic(root, s.draft || s.video, op.file) })
      }
      if (path === 'voice') {
        const s = read(root)
        if (s.id !== id || s.version !== op.version || s.draftRevision !== op.draftRevision)
          throw Error('请先刷新工程后再试听')
        return send(await prepareVoice(root, s.draft || s.video, op))
      }
      if (path === 'action' && uiActions.has(op.type)) {
        const before = read(root)
        const cap = runtimeInfo(root, before.video)
        if (
          !cap.edit &&
          ['draft', 'edit', 'save'].includes(op.type) &&
          !(cap.old && op.type === 'save' && before.draft)
        )
          throw Error('当前运行库仅支持预览与标注，请先升级副本')
        if (op.type === 'restore') runtimeInfo(root, version(root, op.target))
        if (cap.cursorOnly && ['draft', 'edit'].includes(op.type)) {
          const { cursor: prev, ...base } = before.draft || before.video
          const { cursor: next, ...incoming } = op.video || {}
          if (JSON.stringify(base) !== JSON.stringify(incoming)) throw Error('此运行库只支持指针调整')
        }
        const s = act(root, op)
        return send(describe(s))
      }
      if (path === 'export') {
        const s = read(root)
        if (s.id !== id || s.version !== op.version) throw Error('工程已更新，请核对导出版本')
        let video = s.video
        let label = s.name
        if (op.id) {
          const selection = s.items.find((i) => i.id === op.id)
          if (
            !selection ||
            selection.status !== 'ready' ||
            selection.attempt !== op.attempt ||
            selection.round !== op.round
          )
            throw Error('预览结果已变化，请重新选择')
          video = preview(root, op.id, op.round)
          label += '-' + op.id + '-R' + op.round
        }
        const report = inspect(root, video)
        if (!report.ok) throw Error(report.errors.join(' · '))
        const options = {
          format: op.format,
          name: label,
          version: op.id ? s.items.find((i) => i.id === op.id).base : s.version,
          preview: !!op.id,
          time: op.time,
        }
        if (op.background) return send(startExport(session, video, options))
        return attachment(await exportVideo(root, video, options))
      }
    }
    deny()
  }
  const server = createServer((req, res) =>
    route(req, res).catch((err) => {
      if (res.headersSent) {
        res.destroy()
        return
      }
      res.writeHead(400, { 'Content-Type': 'application/json' })
      const preserveEdit = [
        'ESTALE',
        'EBUSY',
        'ENOSPC',
        'EIO',
        'EACCES',
        'EPERM',
        'EROFS',
        'EDQUOT',
        'EMFILE',
      ].includes(err.code)
      res.end(JSON.stringify({ error: err.message, ...(preserveEdit && { preserveEdit }) }))
    }),
  )
  return {
    server,
    register,
    registration,
    listen(port = 0) {
      return new Promise((ok, fail) => {
        server.once('error', fail)
        server.listen(port, host, () => {
          server.removeListener('error', fail)
          origin = 'http://' + host + ':' + server.address().port
          ok(origin)
        })
      })
    },
  }
}

// Only the local CLI can attach an additional project. Browser pages cannot
// turn arbitrary system paths into project URLs.
export async function openProjects(roots, port = 4732, auto = false) {
  const service = createReviewServer()
  const keyfile = addressFile(port)
  try {
    await service.listen(port)
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e
    const compatible = await fetch('http://' + host + ':' + port + '/review-build', {
      redirect: 'error',
      signal: AbortSignal.timeout(2500),
    })
      .then(async (res) => res.ok && (await res.json()).signature === buildSignature())
      .catch(() => false)
    if (!compatible) {
      if (auto && port < 4742) return openProjects(roots, port + 1, true)
      throw Error('此端口正在运行其他服务或旧版工作台，请使用其他 --port 端口')
    }
    const key = readFileSync(keyfile, 'utf8')
    const res = await fetch('http://' + host + ':' + port + '/register', {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: 'Bearer ' + key, 'content-type': 'application/json' },
      body: JSON.stringify({ roots }),
    })
    if (!res.ok) throw Error('本机端口已使用，请通过 --port 指定其他端口')
    return res.json()
  }
  try {
    const urls = roots.map(service.register)
    // An exclusive new file avoids following an existing symlink in tmp.
    try {
      unlinkSync(keyfile)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
    writeFileSync(keyfile, service.registration, { flag: 'wx', mode: 0o600 })
    process.once('exit', () => {
      try {
        if (readFileSync(keyfile, 'utf8') === service.registration) unlinkSync(keyfile)
      } catch {}
    })
    return urls
  } catch (e) {
    service.server.close()
    throw e
  }
}

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFileSync, writeFileSync, rmSync, mkdtempSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assetPath, checksum, requireFullEdit } from './project.mjs'
import { bytes, write, ensure } from './store-io.mjs'

const run = promisify(execFile)
const rateHz = 24000
const samples = (t) => Math.round(t * rateHz)
const wavPath = (hash) => 'audio/' + hash + '.wav'
const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
const localSpeech = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $voice = $speaker.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -eq $env:REVIEW_LANG } | Select-Object -First 1
  if (!$voice) { throw 'No local voice installed for this language' }
  $speaker.SelectVoice($voice.VoiceInfo.Name)
  $speaker.Rate=[int]$env:REVIEW_RATE
  $speaker.SetOutputToWaveFile($env:REVIEW_FILE)
  $speaker.Speak([IO.File]::ReadAllText($env:REVIEW_TEXT))
} finally { $speaker.Dispose() }`
const onlineSpeech = `import sys,asyncio,edge_tts
from pathlib import Path
asyncio.run(edge_tts.Communicate(Path(sys.argv[1]).read_text(encoding='utf-8'),sys.argv[2],rate=sys.argv[3]).save(sys.argv[4]))`
async function speech(dir, text, voice, rate) {
  const input = join(dir, 'text.txt')
  writeFileSync(input, text, 'utf8')
  const local = voice.startsWith('local-')
  const file = join(dir, local ? 'line.wav' : 'line.mp3')
  const opts = { windowsHide: true, timeout: 55000, cwd: dir }
  try {
    if (local) {
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', localSpeech], {
        ...opts,
        env: {
          ...process.env,
          REVIEW_LANG: voice.slice(6),
          REVIEW_RATE: String(Math.round(parseInt(rate) / 10)),
          REVIEW_TEXT: input,
          REVIEW_FILE: file,
        },
      })
    } else {
      // Retry only the current line. A transient socket failure late in a
      // take should never discard every successful line and start again.
      for (let attempt = 0; ; attempt++) {
        try {
          await run(
            process.env.PYTHON_PATH || 'python',
            ['-I', '-c', onlineSpeech, input, voice, rate, file],
            opts,
          )
          break
        } catch (error) {
          if (
            attempt >= 2 ||
            error.code === 'ENOENT' ||
            !/Timeout|ECONNRESET|ConnectionReset|ConnectionError|ServerDisconnected|ClientConnector|ClientOSError|NoAudioReceived| 50[234],/.test(
              error.stderr || error.message,
            )
          )
            throw error
          await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)))
        }
      }
    }
  } catch (e) {
    if (local) throw Error('无法使用本机语音，请检查 Windows 语音包或切换在线声线')
    if (e.code === 'ENOENT' || e.stderr?.includes('No module named'))
      throw Error('缺少 Python 或 edge-tts，仍可编辑字幕或选择本机声线')
    throw Error('在线配音连接失败，请重试或改用本机声线。原配音未更改')
  }
  return decode(file)
}
async function decode(file) {
  try {
    const { stdout } = await run(
      ffmpeg,
      [
        '-v',
        'error',
        '-nostdin',
        '-protocol_whitelist',
        'file',
        '-format_whitelist',
        'mp3,wav,mov,ogg,aac,flac',
        '-i',
        file,
        '-vn',
        '-ar',
        String(rateHz),
        '-ac',
        '1',
        '-f',
        's16le',
        'pipe:1',
      ],
      { encoding: 'buffer', maxBuffer: 192 * 1024 * 1024, timeout: 30000, windowsHide: true },
    )
    ensure(stdout.length, '配音为空')
    return stdout
  } catch (e) {
    throw Error(e.code === 'ENOENT' ? '配音合成需要 FFmpeg' : '配音解码失败，请检查文件')
  }
}
function wav(data) {
  const buf = Buffer.alloc(44)
  buf.write('RIFF')
  buf.writeUInt32LE(36 + data.length, 4)
  buf.write('WAVEfmt ', 8)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(rateHz, 24)
  buf.writeUInt32LE(rateHz * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(data.length, 40)
  return Buffer.concat([buf, data])
}

export function voiceFile(root, id) {
  const hash = /^voice-([0-9a-f]{64})$/.exec(id)?.[1]
  if (!hash) return
  const sound = bytes(root, wavPath(hash))
  ensure(checksum(sound) === hash, '配音文件已变化')
  return sound
}

// One immutable take, independent of the review baseline and its assets.
// Do not write a draft or publish a version until the listener chooses it.
export async function prepareVoice(root, video, { voice, rate, only, lines }, synthesize = speech) {
  requireFullEdit(root, video)
  ensure(
    /^([a-z]{2}-[A-Z]{2}-[A-Za-z]+Neural|local-(zh-CN|en-US))$/.test(voice) &&
      /^[+-](?:[0-9]|[1-4][0-9]|50)%$/.test(rate),
    '声线或语速无效',
  )
  const v = structuredClone(video),
    cues = v.cues || []
  ensure(cues.length && Array.isArray(lines) && lines.length === cues.length, '请先设置对应字幕和解说词')
  ensure(only == null || (Number.isInteger(only) && cues[only]), '重配段落不存在')
  ensure(v.duration > 0 && v.duration <= 3600, '请将长配音分段处理')
  const previous = v.narration?.lines
  const words = cues.map((c, i) => {
    const id = c.id || String(i)
    const text = only == null || i === only ? lines[i] : (previous?.find((r) => r.id === id)?.text ?? c.text)
    ensure(
      typeof text === 'string' && text.trim() && text.length <= 3000,
      '请检查第 ' + (i + 1) + ' 段解说词',
    )
    return { id, text: text.trim() }
  })
  const dir = mkdtempSync(join(tmpdir(), 'review-speech-'))
  try {
    const base = Buffer.alloc(2 * samples(v.duration))
    if (only != null && v.audio) {
      const asset = v.assets?.find((x) => x.id === v.audio)
      ensure(asset?.type === 'audio', '原配音素材缺失，暂时不能局部替换')
      const source = readFileSync(assetPath(root, asset.path))
      ensure(checksum(source) === asset.sha256, '原配音已被替换，请恢复原件')
      const file = join(dir, 'previous.audio')
      writeFileSync(file, source)
      const raw = await decode(file)
      const { start = 0, end = v.duration, inPoint = 0 } = v.audioClip ?? {}
      ensure(v.audioClip || raw.length <= base.length + 2, '原配音超出画面，请先裁剪')
      raw.copy(base, 2 * samples(start), 2 * samples(inPoint), 2 * samples(inPoint + end - start))
    }
    const changes = []
    for (const [i, c] of cues.entries()) {
      if (only != null && i !== only) continue
      ensure(!c.locked, '第 ' + (i + 1) + ' 条字幕已锁定')
      const raw = await synthesize(dir, words[i].text, voice, rate)
      const offset = samples(c.start)
      const end = (offset + raw.length / 2) / rateHz
      const limit = cues[i + 1]?.start ?? v.duration
      ensure(
        end <= limit,
        '第 ' + (i + 1) + ' 段超出可用时长 ' + (end - limit).toFixed(2) + ' 秒，请缩短解说词或加快语速',
      )
      if (only != null) base.fill(0, offset * 2, 2 * samples(c.end))
      raw.copy(base, offset * 2)
      changes.push({ i, start: c.start, old: c.end, end, caption: c.text, script: words[i].text })
      c.end = end
    }
    const sound = wav(base),
      sha256 = checksum(sound),
      id = 'voice-' + sha256,
      path = wavPath(sha256)
    if (!existsSync(join(root, path))) write(root, path, sound)
    else voiceFile(root, id)
    v.assets ??= []
    if (!v.assets.some((a) => a.id === id))
      v.assets.push({ id, type: 'audio', sha256, path, duration: v.duration })
    v.audio = id
    delete v.audioClip
    v.narration = { voice, rate, lines: words }
    return { video: v, changes }
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}

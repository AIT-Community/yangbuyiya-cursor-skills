#!/usr/bin/env node
// A prebuilt release has no npm dependencies. Only operate on explicitly
// managed tool directories. Never scan the user's project directories.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  readdirSync, realpathSync, renameSync, rmSync, rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const self = fileURLToPath(import.meta.url);
const home = dirname(dirname(self));
const release = 'review-release.json';
const format = 'yangbuyiya-cursor-skills-release';
const legacyFormat = 'yangbuyiya-cursor-release';
const defaultVersion = '1.0.0';
const versionPattern = /^\d+\.\d+\.\d+$/;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const control = dir => join(dirname(dir), '.' + basename(dir) + '.review-control');
const regular = file => lstatSync(file, { throwIfNoEntry: false })?.isFile();
const lockName = dir => join(control(dir), 'switch.lock');
const activeName = dir => join(control(dir), 'active.json');

function check(condition, message) {
  if (!condition) throw Error(message);
}

// Called by video-review.mjs. The PID file lives outside the installation,
// so a running CLI or service will block a version switch on Windows and POSIX.
export function markRunning() {
  if (!regular(join(home, release))) return;
  const state = control(home);
  if (!existsSync(state)) return;
  check(lstatSync(state).isDirectory(), '安装管理目录无效');
  const file = join(state, 'running-' + process.pid);
  if (regular(file)) unlinkSync(file); // OS may have reused a previous PID.
  writeFileSync(file, '', { flag: 'wx' });
  process.once('exit', () => {
    try { unlinkSync(file); } catch {}
  });
  check(!existsSync(lockName(home)), '安装正在切换版本，请稍后重试');
}

function idle(dir) {
  for (const name of readdirSync(control(dir))) {
    const match = /^running-(\d+)$/.exec(name);
    if (!match) continue;
    try {
      process.kill(Number(match[1]), 0);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
      unlinkSync(join(control(dir), name));
      continue;
    }
    throw Error('工作台仍在运行，请先保存手调、等待任务完成并退出服务，进程 ' + match[1]);
  }
}

// Explicit release allowlist. Old exports, user projects, developer tools,
// browser state, caches, tests and source maps have no path into a release.
const members = (prefix, names) => names.split(' ').map(name => prefix + name);
const staticFiles = [
  'LICENSE', 'README.md', 'SKILL.md', 'agents/openai.yaml',
  ...members('scripts/', 'video-review.mjs add-cursor.mjs review-install.mjs'),
  ...members('references/', 'paths.md usage.md workbench-guide.md workbench-review.md review-install.md'),
  ...members('references/cinematic-motion/', 'director.md cooperation.md tension.md camera.md depth.md interface.md particles.md sound.md'),
  ...members('assets/', 'logo.png cursor-all.png'),
  ...members('demos/', 'click.gif drag.gif point.gif tag.gif'),
  ...members('demos/', 'paper-flight.png workbench.gif workbench.png trajectory.png transition.png annotate.png compare.png timeline.png audio.png'),
  ...members('assets/cursor/', 'LICENSE package.json cursor-spec.json bezier.js cursor-rig.js cursors.js drag-swing.mjs figure-eight.js flight.js index.js interpolate.js pointer.js route.js sequence.js'),
  ...members('assets/cursor/svg/', 'cursor-arrow-yangbuyiya-blue.svg cursor-arrow.svg cursor-grab.svg'),
  ...members('workbench/', 'build.mjs index.html motion.js project.json runtime.bundle.js scene.js server.mjs sketch.js template.html trajectory.js'),
  ...members('workbench/review/', 'export-audio.mjs export-clips.mjs export-job.mjs export-media.mjs export-player.mjs export.mjs jobs.mjs legacy.mjs project.mjs relink.mjs service.mjs store-diff.mjs store-io.mjs store.mjs upgrade.mjs voice.mjs dist/index.html'),
  ...members('workbench/review/runtime/', 'check.mjs studio-check.mjs mix.mjs demo.json studio.json assets/studio-voice.mp3 assets/studio-music.mp3 assets/studio-click.wav legacy.mjs player-v1.js player-v2.js hands.js player.js'),
];
const defaults = {
  'workbench/project.json': 'aad6892de32abad64c855a6e06dbec0be17a9a34364d600ff13c124f1cc8275f',
  'workbench/index.html': '5c9a997bb13effee565cac79e3abcd559d20e79e584d3b918bc9634cd0a71841',
};

function file(root, key) {
  check(/^[\w.-]+(?:\/[\w.-]+)*$/.test(key) && !key.split('/').some(s => s === '.' || s === '..'),
    '发布路径无效 ' + key);
  let source = root;
  for (const part of key.split('/')) {
    source = join(source, part);
    check(!lstatSync(source).isSymbolicLink(), '不能通过链接安装文件 ' + key);
  }
  check(regular(source), '发布文件无效 ' + key);
  return source;
}

function content(root) {
  const html = readFileSync(file(root, 'workbench/review/dist/index.html'), 'utf8');
  const dist = [...html.matchAll(/(?:src|href)="\.\/(assets\/[\w.-]+\.(?:js|css))"/g)]
    .map(m => 'workbench/review/dist/' + m[1]);
  check(dist.some(k => k.endsWith('.js')) && dist.some(k => k.endsWith('.css')), '缺少预构建的工作台前端，请先构建发布版');
  return [...staticFiles, ...dist];
}

function verify(root, expected) {
  check(lstatSync(root).isDirectory(), '工具目录不能是链接');
  const data = readFileSync(file(root, release));
  const digest = hash(data);
  check(!expected || digest === expected, '发布清单已被修改，已保留原安装');
  const info = JSON.parse(data);
  check((info.format === format || info.format === legacyFormat) && versionPattern.test(info.version) && info.files &&
    typeof info.files === 'object', '无法识别发布清单');
  const files = Object.keys(info.files);
  const directories = new Set();
  for (const key of files) {
    check(hash(readFileSync(file(root, key))) === info.files[key], '检测到本地定制或文件损坏，已保留 ' + key);
    for (let dir = dirname(key); dir !== '.'; dir = dirname(dir)) directories.add(dir.replaceAll('\\', '/'));
  }
  function inspect(dir = '') {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const key = dir ? dir + '/' + entry.name : entry.name;
      if (entry.isDirectory() && directories.has(key)) inspect(key);
      else check(entry.isFile() && (key === release || Object.hasOwn(info.files, key)),
        '检测到安装目录内的额外文件或工程，已保留 ' + key);
    }
  }
  inspect();
  return { ...info, digest };
}

function copy(root, dest, keys) {
  const files = {};
  for (const key of keys) {
    const source = file(root, key);
    const path = join(dest, key);
    mkdirSync(dirname(path), { recursive: true });
    copyFileSync(source, path);
    const bytes = readFileSync(path);
    if (Object.hasOwn(defaults, key))
      check(hash(bytes.toString().replaceAll('\r\n', '\n')) === defaults[key],
        '旧工作台含非发行内容，请从干净副本打包 ' + key);
    files[key] = hash(bytes);
  }
  return files;
}

function smoke(root) {
  const scratch = mkdtempSync(join(dirname(root), '.smoke-'));
  const source = [
    "import { initProject, inspect } from './workbench/review/project.mjs'",
    "import { createReviewServer } from './workbench/review/service.mjs'",
    "const root=initProject(process.argv[1], '安装自检')",
    "if (!inspect(root).ok) throw Error('示例或运行库不完整')",
    "const service=createReviewServer()",
    "await service.listen(0)",
    "try {",
    "  const address=service.register(root)",
    "  for (const item of ['', 'state', 'engine/player.js']) {",
    "    const response=await fetch(address+item)",
    "    const body=await response.text()",
    "    if (!response.ok || !body.length || (item==='state' && !JSON.parse(body).checks.ok)) throw Error('启动失败 '+item)",
    "  }",
    "} finally { service.server.close() }",
  ].join('\n');
  const options = { cwd: root, windowsHide: true, timeout: 30000, stdio: 'pipe' };
  try {
    for (const path of content(root).filter(key => key.startsWith('workbench/review/dist/') && key.endsWith('.js'))) {
      execFileSync(process.execPath, ['--check', '--input-type=module'], { ...options, input: readFileSync(join(root, path)) });
    }
    execFileSync(process.execPath, ['scripts/video-review.mjs', '--help'], options);
    execFileSync(process.execPath, ['--input-type=module', '-e', source, scratch], options);
  } catch (error) {
    throw Error('暂存启动检查失败，未切换版本。' + (error.stderr?.toString() || error.message));
  } finally {
    if (dirname(scratch) === dirname(root)) rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}

export function pack(out, version = defaultVersion) {
  check(versionPattern.test(version), '版本号应为三段数字');
  const dest = resolve(out);
  check(!existsSync(dest), '发布目录已存在，请使用新目录');
  mkdirSync(dirname(dest), { recursive: true });
  const stage = mkdtempSync(join(dirname(dest), '.pack-'));
  try {
    const files = copy(home, stage, content(home));
    const manifest = { format, version, schema: 1, engine: 3, node: '>=20',
      optional: ['Chrome/Edge', 'FFmpeg', 'FFprobe', 'Python', 'edge-tts'], files };
    writeFileSync(join(stage, release), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
    smoke(stage);
    verify(stage);
    renameSync(stage, dest);
    return { path: dest, version, files: Object.keys(files).length };
  } finally {
    if (dirname(stage) === dirname(dest)) rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
  }
}

function probe(program, args) {
  return spawnSync(program, args, { windowsHide: true, timeout: 7000, stdio: 'ignore' }).status === 0;
}

export async function doctor(path = home) {
  const root = realpathSync(path);
  const { findBrowser } = await import('../workbench/review/export-media.mjs');
  const source = root === home && !existsSync(join(root, release));
  const installed = regular(activeName(root)) && readJSON(activeName(root)).active;
  const info = source ? { version: '开发目录' } : verify(root, installed);
  const python = process.env.PYTHON_PATH || 'python';
  const browser = findBrowser();
  const tools = {
    browser: browser || null,
    ffmpeg: probe(process.env.FFMPEG_PATH || 'ffmpeg', ['-version']),
    ffprobe: probe(process.env.FFPROBE_PATH || 'ffprobe', ['-version']),
    python: probe(python, ['-I', '--version']),
    edgeTts: probe(python, ['-I', '-c', 'import edge_tts']),
  };
  const workbench = Number(process.versions.node.split('.')[0]) >= 20 && content(root).every(key => regular(join(root, key)));
  return { path: root, version: info.version, installed: !!installed, node: process.versions.node, tools,
    workbench, mp4: !!browser && tools.ffmpeg && tools.ffprobe, onlineSpeech: tools.ffmpeg && tools.edgeTts };
}

function newer(next, current) {
  const a = next.split('.').map(Number), b = current.split('.').map(Number);
  return a[0] > b[0] || (a[0] === b[0] && (a[1] > b[1] || (a[1] === b[1] && a[2] > b[2])));
}

// Removal is limited to the checked inventory. An unexpected file that
// arrived after the check prevents empty-directory removal and is retained.
function removeTool(root, info) {
  const dirs = new Set();
  verify(root, info.digest);
  for (const key of [...Object.keys(info.files), release]) {
    const path = file(root, key);
    unlinkSync(path);
    for (let dir = dirname(path); dir !== root; dir = dirname(dir)) dirs.add(dir);
  }
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) rmdirSync(dir);
  rmdirSync(root);
}

export function manage(command, destination, source = home) {
  const install = command === 'install', remove = command === 'uninstall', rollback = command === 'rollback';
  check(install || remove || rollback || command === 'upgrade', '未知安装操作');
  const path = resolve(destination);
  check(dirname(path) !== path, '请指定独立工具目录');
  if (install) mkdirSync(dirname(path), { recursive: true });
  const dest = join(realpathSync(dirname(path)), basename(path));
  const state = control(dest);
  if (install && !existsSync(state)) mkdirSync(state);
  check(lstatSync(state, { throwIfNoEntry: false })?.isDirectory(), '不是受管理的安装目录，已保留原件');
  const active = activeName(dest);
  const lock = lockName(dest);
  writeFileSync(lock, String(process.pid), { flag: 'wx' });
  let stage;
  try {
    idle(dest);
    const prior = regular(active) ? readJSON(active) : {};
    if (install) check(!existsSync(dest) && !prior.active, '安装位置已占用，请另选新目录或升级现有安装');
    else check(prior.active && regular(join(dest, release)), '不是受管理的安装目录，已保留原件');
    const current = install ? null : verify(dest, prior.active);
    let next;
    if (!remove) {
      if (rollback) {
        check(/^version-[\da-f-]{36}$/.test(prior.previous) && prior.previousHash, '没有可回滚的工具版本');
        source = join(state, prior.previous);
      }
      source = realpathSync(source);
      next = verify(source, rollback ? prior.previousHash : undefined);
      if (command === 'upgrade') check(newer(next.version, current.version), '请选择更高版本，恢复上一份请使用 rollback');
      stage = mkdtempSync(join(state, '.stage-'));
      copy(source, stage, [...Object.keys(next.files), release]);
      verify(stage, next.digest);
      smoke(stage);
      verify(stage, next.digest);
    }
    idle(dest);
    const previous = current && !remove ? 'version-' + randomUUID() : null;
    const old = join(state, previous ?? 'remove-' + randomUUID());
    const record = { active: next?.digest ?? null, previous, previousHash: current?.digest };
    const change = join(state, 'switch-' + randomUUID() + '.json');
    writeFileSync(change, JSON.stringify(record), { flag: 'wx' });
    let saved = false, switched = false;
    try {
      if (current) {
        verify(dest, prior.active);
        renameSync(dest, old);
        saved = true;
      }
      if (stage) {
        renameSync(stage, dest);
        switched = true;
      }
      renameSync(change, active);
    } catch (error) {
      if (switched) renameSync(dest, stage);
      if (saved) renameSync(old, dest);
      if (regular(change)) unlinkSync(change);
      throw error;
    }
    if (remove) removeTool(old, current);
    return { command, path: dest, version: next?.version ?? null, backup: previous ? old : undefined };
  } finally {
    if (stage && dirname(stage) === state) rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
    unlinkSync(lock);
  }
}

const usage = [
  `node scripts/review-install.mjs pack <发布目录> [--version ${defaultVersion}]`,
  'node scripts/review-install.mjs doctor [安装目录]',
  'node scripts/review-install.mjs install|upgrade <安装目录> [--from 发布目录]',
  'node scripts/review-install.mjs rollback|uninstall <安装目录>',
].join('\n');

async function main() {
  const { positionals: [command, dest, ...extra], values } = parseArgs({
    allowPositionals: true, options: {
      version: { type: 'string' }, from: { type: 'string' }, help: { type: 'boolean' },
    },
  });
  if (values.help || !command) return console.log(usage);
  check(!extra.length && (command === 'doctor' || dest), usage);
  const result = command === 'pack' ? pack(dest, values.version) :
    command === 'doctor' ? await doctor(dest) : manage(command, dest, values.from);
  console.log(JSON.stringify(result, null, 2));
  if (command === 'doctor' && !result.workbench) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === self) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

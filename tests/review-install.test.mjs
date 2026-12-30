import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import { manage, pack } from '../scripts/review-install.mjs';

function run(script, args, env = {}) {
  return execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8', timeout: 30000, windowsHide: true, env: { ...process.env, NODE_PATH: '', ...env },
  }).trim();
}

test('AC20 纯发行目录可启动，检测缺少的可选依赖，保护定制和在途任务，失败升级可回滚，卸载保留工程', async t => {
  const temp = mkdtempSync(join(tmpdir(), 'cursor-install-'));
  t.after(() => {
    if (dirname(temp) === tmpdir()) rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
  });
  const release = join(temp, '测试发布包');
  const dest = join(temp, '技能目录');
  const cli = join(dest, 'scripts', 'video-review.mjs');
  const installer = join(dest, 'scripts', 'review-install.mjs');
  const manifest = join(release, 'review-release.json');
  assert.equal(pack(release).version, '1.0.0');
  const info = JSON.parse(readFileSync(manifest));
  const skillName = 'yangbuyiya-cursor-skills';
  assert.equal(info.format, skillName + '-release');
  assert.ok(readFileSync(join(release, 'SKILL.md'), 'utf8').split(/\r?\n/).includes('name: ' + skillName));
  assert.ok(readFileSync(join(release, 'agents/openai.yaml'), 'utf8').includes('$' + skillName + ' '));
  assert.equal(info.version, '1.0.0');
  assert.equal(info.engine, 3);
  assert.equal(info.schema, 1);
  // README images and the Skill's guide links must work in a stand-alone, offline release.
  function guideLinks(source, markdown = readFileSync(join(release, source), 'utf8')) {
    const links = new Set();
    for (const match of markdown.matchAll(/\]\(([^)\s]+)\)|(?:href|src)="([^"]+)"/g)) {
      const path = (match[1] || match[2]).split('#')[0];
      if (!path || /^(?:https?:|mailto:)/i.test(path)) continue;
      const key = posix.join(posix.dirname(source), path);
      assert.ok(!posix.isAbsolute(path) && Object.hasOwn(info.files, key), source + ' 引用的文件未打包 ' + path);
      links.add(key);
    }
    return links;
  }
  const readme = readFileSync(join(release, 'README.md'), 'utf8');
  assert.ok(readme.includes('https://github.com/yangbuyiya/' + skillName + '/releases/download/v' + info.version + '/' + skillName + '-v' + info.version + '.zip'));
  guideLinks('README.md', readme);
  const director = 'references/cinematic-motion/director.md';
  assert.ok(guideLinks('SKILL.md').has(director), '技能入口缺少创意导演指南链接');
  const prompts = guideLinks(director);
  for (const name of ['cooperation', 'tension', 'camera', 'depth', 'interface', 'particles', 'sound']) {
    const prompt = 'references/cinematic-motion/' + name + '.md';
    assert.ok(prompts.has(prompt), '导演指南缺少动效提示词链接 ' + name);
    guideLinks(prompt);
  }
  assert.ok(info.files['workbench/review/runtime/player-v1.js']);
  assert.ok(info.files['workbench/review/runtime/demo.json']);
  for(const name of ['studio.json','assets/studio-voice.mp3','studio-check.mjs','hands.js','player-v2.js'])assert.ok(info.files['workbench/review/runtime/'+name]);
  for (const item of ['workbench/exports', 'videos', 'workbench/review/src', 'workbench/review/node_modules', '.trellis'])
    assert.equal(existsSync(join(release, item)), false);
  assert.equal(manage('install', dest, release).version, '1.0.0');
  const missing = join(temp, 'not-installed');
  const doctor = JSON.parse(run(installer, ['doctor'], {
    FFMPEG_PATH: missing, FFPROBE_PATH: missing, PYTHON_PATH: missing,
  }));
  assert.equal(doctor.installed, true);
  assert.equal(doctor.workbench, true);
  assert.equal(doctor.mp4, false);
  assert.equal(doctor.onlineSpeech, false);
  const project = run(cli, ['new', '独立视频', '--root', join(temp, 'videos')]);
  const original = readFileSync(join(project, 'project.json'));
  assert.equal(JSON.parse(run(cli, ['check', project])).ok, true);
  assert.throws(() => manage('uninstall', project), /受管理/);
  const custom = join(dest, 'SKILL.md');
  const before = readFileSync(custom);
  writeFileSync(custom, '本地内容');
  assert.throws(() => manage('upgrade', dest, release), /定制/);
  assert.equal(readFileSync(custom, 'utf8'), '本地内容');
  writeFileSync(custom, before);
  const extra = join(dest, '自定义场景.js');
  writeFileSync(extra, '用户文件');
  assert.throws(() => manage('uninstall', dest), /额外文件/);
  assert.equal(readFileSync(extra, 'utf8'), '用户文件');
  unlinkSync(extra);
  const installed = await import(pathToFileURL(installer));
  installed.markRunning();
  assert.throws(() => manage('upgrade', dest, release), /仍在运行/);
  unlinkSync(join(temp, '.技能目录.review-control', 'running-' + process.pid));

  // The candidate has a consistent checksum, but its application cannot boot.
  const key = 'workbench/review/runtime/demo.json';
  const file = join(release, key);
  const saved = readFileSync(file);
  info.version = '1.0.1';
  writeFileSync(file, '{}');
  assert.throws(() => manage('upgrade', dest, release), /损坏/);
  const publish = () => {
    info.files[key] = createHash('sha256').update(readFileSync(file)).digest('hex');
    writeFileSync(manifest, JSON.stringify(info));
  };
  publish();
  assert.throws(() => manage('upgrade', dest, release), /启动检查失败/);
  assert.equal(JSON.parse(run(cli, ['check', project])).ok, true);
  writeFileSync(file, saved);
  publish();
  const upgrade = manage('upgrade', dest, release);
  assert.equal(upgrade.version, '1.0.1');
  assert.ok(existsSync(join(upgrade.backup, 'scripts', 'video-review.mjs')));
  assert.equal(manage('rollback', dest).version, '1.0.0');
  assert.equal(JSON.parse(run(cli, ['check', project])).ok, true);
  manage('uninstall', dest);
  assert.equal(existsSync(dest), false);
  assert.deepEqual(readFileSync(join(project, 'project.json')), original);
});

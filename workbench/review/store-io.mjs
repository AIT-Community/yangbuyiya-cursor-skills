import {
  lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

export function ensure(ok, message, code) {
  if (!ok) throw Object.assign(new Error(message), code ? { code } : {});
}

// Only machine-generated paths are accepted here. User-facing names, even
// project names, never become path components inside a project.
function location(root, relative, create = false) {
  let dir = realpathSync(root);
  const names = relative.split('/');
  for (const [n, part] of names.entries()) {
    ensure(/^[a-zA-Z0-9_.-]+$/.test(part) && !part.endsWith('.'), '工程内部路径无效');
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    const last = n === names.length - 1;
    if (stat) {
      ensure(last ? stat.isFile() : stat.isDirectory(), '工程路径包含链接或类型不匹配');
    } else if (!last && create) {
      mkdirSync(dir);
    }
  }
  return dir;
}

export const bytes = (root, path) => readFileSync(location(root, path));
export const digest = data => createHash('sha256').update(data).digest('hex');

export function readJSON(root, path, expected) {
  const data = bytes(root, path);
  if (expected) ensure(digest(data) === expected, '快照内容与发布记录不一致，请恢复原文件：' + path);
  return JSON.parse(data.toString('utf8'));
}

export function write(root, path, data) {
  const dest = location(root, path, true);
  const temp = dest + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temp, data, { flag: 'wx', flush: true });
    renameSync(temp, dest);
  } catch (error) {
    try { unlinkSync(temp); } catch { /* file may not have been created */ }
    throw error;
  }
  return digest(data);
}

export function writeJSON(root, path, object) {
  return write(root, path, JSON.stringify(object, null, 2) + '\n');
}

function ownerAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code !== 'ESRCH'; }
}

// CLI and HTTP can be different processes. Reserve a directory until all
// files are durable and the single publication pointer has been replaced.
export function transaction(root, callback) {
  const lock = join(realpathSync(root), '.review-lock');
  const busy = '工程正在被写入，请稍后重试';
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const stat = lstatSync(lock);
    ensure(stat.isDirectory(), busy, 'EBUSY');
    const [marker] = readdirSync(lock);
    if (marker) {
      const match = /^(\d+)-[\da-f-]{36}$/.exec(marker);
      ensure(match && !ownerAlive(Number(match[1])), busy, 'EBUSY');
      // A second contender reclaiming this abandoned lock cannot unlink a
      // newer owner's unique marker.
      unlinkSync(join(lock, marker));
    } else {
      ensure(Date.now() - stat.mtimeMs > 30000, busy, 'EBUSY');
    }
    rmdirSync(lock);
    mkdirSync(lock);
  }
  const owner = join(lock, process.pid + '-' + randomUUID());
  try {
    writeFileSync(owner, String(process.pid), { flag: 'wx' });
  } catch (error) {
    rmdirSync(lock);
    throw error;
  }
  try { return callback(); }
  finally { unlinkSync(owner); rmdirSync(lock); }
}

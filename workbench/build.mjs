// 将运行库、画面层、轨迹层与工程数据打包为单文件自包含工作台 index.html。
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const skill = dirname(root);
const srcDir = join(skill, 'assets', 'cursor');
const files = readdirSync(srcDir).filter(f => /\.(js|mjs)$/.test(f));

function transform(code) {
  code = code.replace(/export\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"];?/g, (_, names, from) => {
    const pairs = names.split(',').map(s => s.trim()).filter(Boolean).map(n => {
      const [orig, alias] = n.split(/\s+as\s+/).map(s => s.trim());
      return `__exports.${alias || orig} = __re.${orig};`;
    });
    return `{\nconst __re = __req('${basename(from)}');\n${pairs.join('\n')}\n}`;
  });
  code = code.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]\.\/([^'"]+)['"];?/g,
    (_, names, from) => `const {${names.trim()}} = __req('${basename(from)}');`);
  const exports = [];
  code = code.replace(/^export\s+(const|let|var|function|class)\s+([A-Za-z0-9_$]+)/gm, (_, kind, name) => {
    exports.push(name);
    return `${kind} ${name}`;
  });
  code = code.replace(/^export\s*\{([\s\S]*?)\};?/gm, (_, names) => {
    for (const n of names.split(',').map(s => s.trim()).filter(Boolean)) {
      const [orig, alias] = n.split(/\s+as\s+/).map(s => s.trim());
      exports.push(`${alias || orig} = ${orig}`);
    }
    return '';
  });
  return { code, exports };
}

const modules = files.map(file => {
  const { code, exports } = transform(readFileSync(join(srcDir, file), 'utf8'));
  return `__mods['${file}'] = function (__req, __exports) {\n${code}\n${exports.map(e => `__exports.${e} = ${e};`).join('\n')}\n};`;
});

const runtime = `const __mods = {};
const __cache = {};
function __req(id) {
  if (__cache[id]) return __cache[id].exports;
  const m = { exports: {} };
  __cache[id] = m;
  __mods[id](__req, m.exports);
  return m.exports;
}
${modules.join('\n')}
const { cursorMove, cursorFigureEight, dragSwing, drawCursor, evalClickScale,
  evaluateLaggedTagAnchor, CURSOR_THEMES } = __req('index.js');
Object.assign(globalThis, { cursorMove, cursorFigureEight, dragSwing, drawCursor,
  evalClickScale, evaluateLaggedTagAnchor, CURSOR_THEMES });`;

const scene = readFileSync(join(root, 'scene.js'), 'utf8');
const motion = readFileSync(join(root, 'motion.js'), 'utf8');
const project = readFileSync(join(root, 'project.json'), 'utf8');
// 编辑工具只打包进工作台，导出的视频只需要采样和绘制代码。
const editor = ['sketch.js', 'trajectory.js'].map(file => readFileSync(join(root, file), 'utf8')).join('\n');
const sources = JSON.stringify({ runtime, scene, motion }).replace(/<\/script/gi, '<\\/script');

const html = readFileSync(join(root, 'template.html'), 'utf8')
  .replace('/*__RUNTIME__*/', runtime)
  .replace('/*__SCENE__*/', scene)
  .replace('/*__MOTION__*/', motion)
  .replace('/*__SOURCES__*/', sources)
  .replace('/*__EDITOR__*/', () => editor)
  .replace('/*__PROJECT__*/', () => project.replace(/<\/script/gi, '<\\/script'));

writeFileSync(join(root, 'index.html'), html, 'utf8');
writeFileSync(join(root, 'runtime.bundle.js'), runtime, 'utf8');
console.log('built workbench/index.html', (html.length / 1024).toFixed(1), 'KB');

import { execFile } from 'node:child_process';
import { mkdir, readFile, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { atomicWrite } from './store.mjs';

const run = promisify(execFile);
const bundled = ['uncloak-anthropic', 'uncloak-openai'];
const rootName = 'magpie-model-prompts';

async function readJSON(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
}

async function register(executable, folder) {
  // A nested "plugin add" can start a host of its own to list plugins.
  // Do not start another installation from that host or accept warnings for it.
  const task = run(executable, ['plugin', 'add', folder], {
    windowsHide: true, timeout: 4500,
    env: { ...process.env, MAGPIE_PLUGN_ADDING: '1' }
  });
  task.child?.stdin?.end();
  await task;
}

// Bun can record a pasted GitHub URL as the equivalent github: dependency.
function source(spec = '') {
  return spec.replace(/^(?:github:|(?:git\+)?https:\/\/github\.com\/)/i, '')
    .replace(/\.git(?=\/?(?:#|$))/i, '').replace(/\/(?=#|$)/, '').toLowerCase();
}

async function installedNames(plugins, dependencies) {
  const names = new Set();
  for (const { spec } of plugins) {
    if (isAbsolute(spec)) {
      names.add(basename(spec).replace(/\.middleware\.m?js$/, ''));
      if (!bundled.includes(basename(spec))) {
        const pkg = await readJSON(join(spec, 'package.json')).catch(() => ({}));
        if (pkg.name) names.add(pkg.name);
      }
    } else {
      for (const id of bundled) {
        const name = 'magpie-' + id;
        if (source(spec) === source(dependencies[name]) ||
            source(spec) === 'tiancaizhi9098/magpie-plugn#' + id ||
            spec === name || spec.startsWith(name + '@')) names.add(id);
      }
    }
  }
  return names;
}

// A running desktop app may reload the plugin while the CLI is adding it.
async function claim(lock) {
  try {
    if (Date.now() - (await stat(lock)).mtimeMs < 30000) return false;
    await unlink(lock);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { await writeFile(lock, '', { flag: 'wx', mode: 0o600 }); return true; }
  catch (error) { if (error.code === 'EEXIST') return false; throw error; }
}

// Let Magpie own the registry, checks, options, sign-ins and on/off state.
// Only the two plugin directories shipped in this installation are added.
export async function installBundle({ pluginRoot, directory, executable = process.env.MAGPIE_EXE, add = register }) {
  if (!executable || !isAbsolute(executable) || process.env.MAGPIE_PLUGN_ADDING === '1') return;
  const config = dirname(directory);
  const registry = join(config, 'plugins.json');
  const receipt = join(directory, 'bundle.json');
  const { plugins = [] } = await readJSON(registry);
  const { dependencies = {} } = await readJSON(join(config, 'plugins', 'package.json'));
  const root = resolve(pluginRoot);
  const parent = plugins.find(({ spec }) => isAbsolute(spec)
    ? resolve(spec) === root
    : basename(root) === rootName && (source(spec) === source(dependencies[rootName]) ||
      /^tiancaizhi9098\/magpie-plugn(?:#main)?$/.test(source(spec))));
  if (!parent || parent.off) return;
  const installation = parent.addedAt || 'legacy';
  // A later launch or update must not put back a plugin the user removed.
  if ((await readJSON(receipt)).installation === installation) return;

  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = join(directory, 'bundle.installing');
  if (!await claim(lock)) return;
  try {
    if ((await readJSON(receipt)).installation === installation) return;
    const current = await readJSON(registry);
    const installed = await installedNames(current.plugins, dependencies);
    const rejected = [];
    for (const id of bundled) {
      const name = 'magpie-' + id;
      if (installed.has(id) || installed.has(name) || current.left?.some(x => x.package === name)) continue;
      const folder = join(root, 'plugins', id);
      try {
        const expected = join(await realpath(root), 'plugins', id);
        if (await realpath(folder) !== expected || (await readJSON(join(folder, 'package.json'))).name !== name) {
          throw new Error('无效的插件目录');
        }
        await add(executable, folder);
        if (!(await readJSON(registry)).plugins?.some(p => p.spec === folder)) throw new Error('插件未注册');
      } catch { rejected.push(id); }
    }
    if (rejected.length) throw new Error('未注册的插件 ' + rejected.join(', '));
    await atomicWrite(receipt, JSON.stringify({ installation }) + '\n');
  } finally { await unlink(lock); }
}

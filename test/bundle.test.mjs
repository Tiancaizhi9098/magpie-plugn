import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { installBundle } from '../lib/bundle.mjs';

const ids = ['uncloak-anthropic', 'uncloak-openai'];
const repo = 'github:Tiancaizhi9098/magpie-plugn';
const packageName = 'magpie-model-prompts';

async function fixture(t, local = false) {
  const config = await mkdtemp(join(tmpdir(), 'magpie bundle-'));
  t.after(() => rm(config, { recursive: true, force: true }));
  const directory = join(config, 'model-prompts');
  const pluginRoot = local ? join(config, 'custom plugin') : join(config, 'plugins', 'node_modules', packageName);
  const folder = id => join(pluginRoot, 'plugins', id);
  const registry = join(config, 'plugins.json');
  const save = async (path, obj) => writeFile(path, JSON.stringify(obj));
  const parent = { spec: local ? pluginRoot : repo, addedAt: '2026-10-12T01:02:03Z' };
  const state = { plugins: [parent] };
  await mkdir(join(config, 'plugins'), { recursive: true });
  await save(join(config, 'plugins', 'package.json'), { dependencies: { [packageName]: repo } });
  for (const id of ids) {
    await mkdir(folder(id), { recursive: true });
    await writeFile(join(folder(id), 'package.json'),
      await readFile(new URL('../plugins/' + id + '/package.json', import.meta.url)));
  }
  const sync = () => save(registry, state);
  await sync();
  const calls = [];
  const executable = join(config, 'magpie');
  const add = async (exe, path) => {
    assert.equal(exe, executable);
    assert.ok(ids.some(id => path === folder(id)));
    calls.push(basename(path));
    state.plugins.push({ spec: path, off: false });
    await sync();
  };
  const run = overrides => installBundle({ pluginRoot, directory, executable, add, ...overrides });
  return { state, parent, calls, folder, run, sync, add, directory };
}

test('one repository install registers both local plugins even with concurrent host starts', async t => {
  const { run, parent, calls, state, sync } = await fixture(t);
  parent.spec = 'https://github.com/Tiancaizhi9098/magpie-plugn.git';
  await sync();
  await Promise.all([run(), run(), run()]);
  assert.deepEqual(calls, ids);
  assert.equal(state.plugins.length, 3);
  for (let mask = 0; mask < 8; mask++) {
    state.plugins.forEach((entry, i) => { entry.off = Boolean(mask & (1 << i)); });
    await sync();
    await run();
    assert.deepEqual(calls, ids, 'loading must leave the three native toggles alone');
  }
});

test('upgrade keeps an independently installed branch, its options and its off state', async t => {
  const { state, run, sync, calls } = await fixture(t);
  const previous = { spec: repo + '#uncloak-anthropic', off: true, options: { providers: ['relay'] } };
  state.plugins.unshift(previous);
  await sync();
  await run();
  assert.deepEqual(calls, ['uncloak-openai']);
  assert.deepEqual(state.plugins[0], previous);
  assert.equal(state.plugins.length, 3);
});

test('local upgrades recognize renamed plugin directories and do not recreate removed plugins', async t => {
  const { run, state, sync, directory, calls } = await fixture(t, true);
  const renamed = join(directory, 'custom name');
  await mkdir(renamed, { recursive: true });
  await writeFile(join(renamed, 'package.json'), '{"name":"magpie-uncloak-openai"}');
  state.plugins.push({ spec: renamed, off: true });
  state.left = [{ package: 'magpie-uncloak-anthropic' }];
  await sync();
  await run();
  assert.deepEqual(calls, []);
});

test('a user removal stays effective even after Magpie expires its removed-plugin history', async t => {
  const { run, state, sync, calls } = await fixture(t, true);
  await run();
  state.plugins.splice(1, 1);
  await sync();
  await run();
  assert.deepEqual(calls, ids);
  assert.equal(state.plugins.length, 2);
});

test('a failed registration leaves the other plugin usable and retries only the missing one', async t => {
  const { run, add, calls } = await fixture(t);
  await assert.rejects(run({ add: async (exe, path) => {
    if (basename(path) === ids[0]) throw new Error('CLI failed');
    await add(exe, path);
  } }), /uncloak-anthropic/);
  assert.deepEqual(calls, [ids[1]]);
  await run();
  assert.deepEqual(calls, [ids[1], ids[0]]);
});

test('no child installation outside this enabled Magpie installation or for a mismatched package', async t => {
  const { run, parent, calls, sync, folder } = await fixture(t);
  await run({ executable: '' });
  parent.off = true;
  await sync();
  await run();
  parent.off = false;
  parent.spec = repo + '#uncloak-openai';
  await sync();
  await run();
  assert.deepEqual(calls, []);
  parent.spec = repo;
  await sync();
  await writeFile(join(folder(ids[0]), 'package.json'), '{"name":"unrelated"}');
  await assert.rejects(run(), /uncloak-anthropic/);
  assert.deepEqual(calls, [ids[1]]);
});

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import ts from 'typescript';

const compile = async (path) => ts.transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const url = (code) => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
const reloadUrl = url(await compile('../src/lib/reloadOnce.ts'));
const reactUrl = pathToFileURL(createRequire(import.meta.url).resolve('react')).href;
const code = (await compile('../src/lib/lazyWithReload.ts')).replace('"./reloadOnce"', JSON.stringify(reloadUrl)).replace('"react"', JSON.stringify(reactUrl));
const { loadWithReload } = await import(url(code));
function browser() {
  const stored = new Map();
  let reloads = 0;
  globalThis.sessionStorage = { getItem: (key) => stored.get(key), setItem: (key, value) => stored.set(key, value) };
  globalThis.window = { location: { reload: () => { reloads++; } } };
  return { reloads: () => reloads };
}
const validSeed = (value) => Boolean(value && Array.isArray(value.SEED_TASKS_DATA) && Array.isArray(value.SEED_NOTES_DATA));

test('a valid seed module loads without a reload', async () => {
  const b = browser();
  const data = { SEED_TASKS_DATA: [], SEED_NOTES_DATA: [] };
  assert.equal(await loadWithReload(async () => data, validSeed), data);
  assert.equal(b.reloads(), 0);
});

test('a null seed module triggers recovery before destructuring it', async () => {
  const b = browser();
  let seeded = false;
  const pending = loadWithReload(async () => null, validSeed).then(() => { seeded = true; });
  await new Promise(setImmediate);
  assert.equal(b.reloads(), 1);
  assert.equal(seeded, false);
  const result = await Promise.race([pending.then(() => 'resolved'), Promise.resolve('pending')]);
  assert.equal(result, 'pending');
});

test('missing exports after a recovery are reported without a reload loop', async () => {
  const b = browser();
  loadWithReload(async () => undefined, validSeed);
  await new Promise(setImmediate);
  await assert.rejects(loadWithReload(async () => ({}), validSeed, 'Seed exports missing'), /Seed exports missing/);
  assert.equal(b.reloads(), 1);
});

test('a rejected chunk is recovered once, then the original failure is surfaced', async () => {
  const b = browser();
  const error = new Error('Failed to fetch dynamically imported module');
  loadWithReload(async () => { throw error; }, validSeed);
  await new Promise(setImmediate);
  await assert.rejects(loadWithReload(async () => { throw error; }, validSeed), error);
  assert.equal(b.reloads(), 1);
});

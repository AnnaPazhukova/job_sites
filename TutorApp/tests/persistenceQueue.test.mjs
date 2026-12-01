import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/persistenceQueue.ts', import.meta.url), 'utf8');
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { createPersistenceQueue } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
const conflict = new Error('conflict');
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};
function fixture(overrides = {}) {
  let confirmed = { title: 'old', body: 'old', remote: 0 };
  const writes = [];
  const options = {
    ready: async () => {},
    getConfirmed: () => confirmed,
    setConfirmed: (value) => { confirmed = value; },
    write: async (value) => { writes.push(value); },
    isConflict: (error) => error === conflict,
    ...overrides,
  };
  return { enqueue: createPersistenceQueue(options), writes, getConfirmed: () => confirmed, setConfirmed: options.setConfirmed };
}

test('rapid saves are serialized and preserve both edits', async () => {
  const gate = deferred();
  const writes = [];
  let active = 0;
  let maximumActive = 0;
  const f = fixture({ write: async (value) => {
    maximumActive = Math.max(maximumActive, ++active);
    if (writes.length === 0) await gate.promise;
    writes.push(value);
    active--;
  } });
  const first = f.enqueue((value) => ({ ...value, title: 'edited title' }));
  const second = f.enqueue((value) => ({ ...value, body: 'edited body' }));
  await new Promise(setImmediate);
  assert.equal(active, 1);
  gate.resolve();
  await Promise.all([first, second]);
  assert.equal(maximumActive, 1);
  assert.deepEqual(writes.at(-1), { title: 'edited title', body: 'edited body', remote: 0 });
});

test('repeated cross-device conflicts rebase the local edit onto fresh data', async () => {
  let attempts = 0;
  let reads = 0;
  const f = fixture({
    write: async () => { if (++attempts < 3) throw conflict; },
    refetch: async () => ({ title: 'remote title', body: 'old', remote: ++reads }),
  });
  const saved = await f.enqueue((value) => ({ ...value, body: 'local body' }));
  assert.deepEqual(saved, { title: 'remote title', body: 'local body', remote: 2 });
  assert.equal(attempts, 3);
  assert.deepEqual(f.getConfirmed(), saved);
});

test('a later queued edit includes changes found during an earlier conflict retry', async () => {
  let attempts = 0;
  const f = fixture({
    write: async () => { if (++attempts === 1) throw conflict; },
    refetch: async () => ({ title: 'old', body: 'old', remote: 10 }),
  });
  await Promise.all([
    f.enqueue((value) => ({ ...value, title: 'local title' })),
    f.enqueue((value) => ({ ...value, body: 'local body' })),
  ]);
  assert.deepEqual(f.getConfirmed(), { title: 'local title', body: 'local body', remote: 10 });
});

test('a failed refresh never falls back to empty data and writes again', async () => {
  const networkError = new Error('offline');
  let writes = 0;
  const f = fixture({ write: async () => { writes++; throw conflict; }, refetch: async () => { throw networkError; } });
  await assert.rejects(f.enqueue((value) => ({ ...value, body: 'local' })), networkError);
  assert.equal(writes, 1);
  assert.equal(f.getConfirmed().body, 'old');
});

test('full replacement conflicts are surfaced without overwriting server data', async () => {
  let reads = 0;
  const f = fixture({ write: async () => { throw conflict; }, refetch: async () => { reads++; return {}; } });
  await assert.rejects(f.enqueue({ title: 'replacement' }), conflict);
  assert.equal(reads, 0);
});

test('conflict retries are bounded and a failure does not block the next save', async () => {
  let writes = 0;
  let fail = true;
  const f = fixture({
    write: async () => { writes++; if (fail) throw conflict; },
    refetch: async () => ({ title: 'remote', body: 'old', remote: writes }),
  });
  await assert.rejects(f.enqueue((value) => ({ ...value, body: 'first' })), conflict);
  assert.equal(writes, 4);
  fail = false;
  await f.enqueue((value) => ({ ...value, body: 'second' }));
  assert.equal(f.getConfirmed().body, 'second');
});

test('saving waits for the initial read and uses the fetched collection', async () => {
  const ready = deferred();
  const f = fixture({ ready: () => ready.promise });
  const saved = f.enqueue((value) => ({ ...value, body: 'local' }));
  await new Promise(setImmediate);
  assert.equal(f.writes.length, 0);
  f.setConfirmed({ title: 'server', body: 'server', remote: 7 });
  ready.resolve();
  assert.deepEqual(await saved, { title: 'server', body: 'local', remote: 7 });
});

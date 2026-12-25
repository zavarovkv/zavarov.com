import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fetchMarkings } from '../scripts/fetch-metkaid-markings.mjs';

test('the build caches only a valid cumulative marking count', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'metkaid-count-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'metkaid.json');
  await writeFile(file, '{"markings":0}');
  const warnings = [];
  const run = request => fetchMarkings({ file, request, warn: message => warnings.push(message) });
  await run(async (url, options) => {
    assert.equal(url, 'https://zavarov.com/profile/metkaid-marks.json');
    assert.equal(options.redirect, 'error');
    return Response.json({ markings: 1234, ignored: true });
  });
  const saved = await readFile(file, 'utf8');
  assert.deepEqual(JSON.parse(saved), { markings: 1234 });
  await run(async () => Response.json({ markings: 1234 }));
  assert.equal(warnings.length, 0);
  for (const markings of [0, 1233, -1, '9999', null, 1234.1, 2 ** 53]) {
    await run(async () => Response.json({ markings }));
  }
  await run(async () => new Response(null, { status: 503 }));
  await run(async () => new Response('not JSON'));
  await run(async () => { throw new Error('offline'); });
  assert.equal(warnings.length, 10);
  assert.equal(await readFile(file, 'utf8'), saved);
});

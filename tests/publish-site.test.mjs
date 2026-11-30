import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { publish, retainedAssets } from '../scripts/publish-site.mjs';

test('cached shell assets have seven days from retirement, including the first deployment and rollbacks', () => {
  const hash = 'a'.repeat(64);
  const keys = ['css/main.min.' + hash + '.css', 'js/main.min.' + hash + '.js', 'fonts/story/regular.' + hash + '.otf',
    'pagefind/pagefind.ru_0123456789.pf_meta', 'pagefind/index/en_0123456.pf_index',
    'pagefind/fragment/ru_abcde01.pf_fragment', 'pagefind/filter/en_0123456.pf_filter'];
  const remote = [...keys, 'pagefind/pagefind-entry.json', 'pagefind/index/old.pf_index', 'withdrawn/index.html', 'data/removed.csv', 'fonts/../other.' + hash + '.otf'];
  const day = 86400000;
  const old = retainedAssets(remote, () => false, {}, day);
  assert.deepEqual(Object.keys(old), keys);
  assert.deepEqual(retainedAssets(remote, () => false, old, 7 * day), old);
  assert.deepEqual(retainedAssets(remote, () => false, old, 8 * day), {});
  const rollback = retainedAssets(remote, key => key === keys[0], old, 3 * day);
  assert.equal(rollback[keys[0]], undefined);
  assert.equal(retainedAssets(remote, () => false, rollback, 4 * day)[keys[0]], 4 * day);
});

test('publishing sets immutable caching on new and previously uploaded versioned fonts', t => {
  const directory = mkdtempSync(join(tmpdir(), 'publish-fonts-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const hash = 'a'.repeat(64);
  const fresh = `private-fonts/body/bold.${hash}.otf`;
  const legacy = `private-fonts/title/medium.${hash}.otf`;
  const cached = `private-fonts/quote/regular.${hash}.woff2`;
  const unversioned = 'fonts/body.woff2';
  for (const key of ['index.html', 'account-layout.html', 'en/account-layout.html', 'pagefind/pagefind-entry.json', fresh, legacy, cached, unversioned]) {
    mkdirSync(join(directory, dirname(key)), { recursive: true });
    writeFileSync(join(directory, key), 'fixture');
  }
  const header = 'public, max-age=31536000, immutable';
  const commands = [];
  publish(directory, 'test-bucket', args => {
    commands.push(args);
    if (args[1] === 'list-objects-v2') return JSON.stringify([legacy, cached, unversioned]);
    if (args[1] === 'head-object') return args.includes(cached) ? header + '\n' : 'None\n';
    return '';
  });
  const uploads = commands.filter(args => args.includes(header));
  assert.deepEqual(uploads.map(args => args[2]).sort(), [fresh, legacy].map(key => join(directory, key)).sort());
  for (const args of uploads) assert.equal(args[args.indexOf('--cache-control') + 1], header);
  const syncs = commands.filter(args => args[1] === 'sync');
  assert.equal(syncs.length, 2);
  assert.ok(syncs[0].includes('pagefind/pagefind-entry.json'));
  assert.ok(syncs[1].includes('pagefind/pagefind-entry.json'));
  const manifest = commands.find(args => args.includes('no-cache'));
  assert.equal(manifest[2], join(directory, 'pagefind/pagefind-entry.json'));
  assert.ok(commands.indexOf(syncs[0]) < commands.indexOf(manifest));
  assert.ok(commands.indexOf(manifest) < commands.indexOf(syncs[1]));
  for (const args of syncs) {
    for (const key of [fresh, legacy, cached]) assert.equal(args[args.indexOf(key) - 1], '--exclude');
    assert.ok(!args.includes(unversioned));
  }
});

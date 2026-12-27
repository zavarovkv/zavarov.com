import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { publish, retainedAssets } from '../scripts/publish-site.mjs';

test('cached shell assets have seven days from retirement, including the first deployment and rollbacks', () => {
  const hash = 'a'.repeat(64);
  const keys = ['css/main.min.' + hash + '.css', 'js/main.min.' + hash + '.js', 'fonts/story/regular.' + hash + '.otf',
    'js/mermaid/chunks/mermaid.esm.min/flowDiagram-KMDKLPNL.mjs', 'pagefind/pagefind.ru_0123456789.pf_meta', 'pagefind/index/en_0123456.pf_index',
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

const manifest = 'pagefind/pagefind-entry.json';
const state = '.deploy/retired-assets.json';
const immutable = 'public, max-age=31536000, immutable';
const md5 = bytes => createHash('md5').update(bytes).digest('hex');

function deployment(t) {
  const directory = mkdtempSync(join(tmpdir(), 'publish-site-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const files = new Map();
  const writes = [];
  const downloads = [];
  const uri = 's3://test-bucket/';
  function local(key, data) {
    mkdirSync(join(directory, dirname(key)), { recursive: true });
    writeFileSync(join(directory, key), data);
  }
  for (const key of ['index.html', 'account-layout.html', 'en/account-layout.html']) local(key, key);
  function seed(key, data, cache = '', etag = md5(data)) {
    files.set(key, { data: Buffer.from(data), cache, etag });
  }
  function run(failUpload) {
    writes.length = 0;
    publish(directory, 'test-bucket', (args, input) => {
      const [, command, source, target] = args;
      const key = args[args.indexOf('--key') + 1];
      if (command === 'list-objects-v2') {
        return JSON.stringify([...files].map(([name, { data, etag }]) => [name, '"' + etag + '"', data.length]));
      }
      if (command === 'head-object') {
        const { cache, type, encoding } = files.get(key);
        return JSON.stringify([cache, type, encoding]);
      }
      if (command === 'delete-object') {
        files.delete(key);
        writes.push(['DELETE', key]);
        return '';
      }
      assert.equal(command, 'cp');
      if (source.startsWith(uri)) {
        const name = source.slice(uri.length);
        const { data } = files.get(name);
        if (target === '-') return data.toString();
        downloads.push(name);
        writeFileSync(target, data);
      } else {
        const name = target.slice(uri.length);
        if (name === failUpload) throw new Error('upload interrupted');
        const option = flag => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
        seed(name, source === '-' ? input : readFileSync(source), option('--cache-control'));
        files.get(name).type = option('--content-type');
        files.get(name).encoding = option('--content-encoding');
        writes.push(['PUT', name]);
      }
      return '';
    });
  }
  return { directory, local, seed, files, writes, downloads, run };
}

test('only fingerprinted assets are immutable and only fingerprinted OTF uses lossless gzip', t => {
  const d = deployment(t);
  const hash = 'a'.repeat(64);
  const font = 'private-fonts/example/regular.' + hash + '.otf';
  const original = Buffer.from([0, 255, 0, 128, 42, 10]);
  d.local(font, original);
  d.seed(font, original, immutable);
  const assets = new Map([
    [`css/main.${hash}.min.${hash}.css`, 'text/css'],
    [`js/main.min.${hash}.js`, 'text/javascript'],
    [`fonts/regular.${hash}.woff2`, 'font/woff2'],
  ]);
  const ordinary = ['index.html', 'fonts/regular.otf', 'css/site.css', 'js/app.12345678.js',
    'pagefind/pagefind.js', 'js/mermaid/mermaid.esm.min.mjs'];
  for (const key of [...assets.keys(), ...ordinary]) {
    d.local(key, key);
    d.seed(key, key);
  }
  d.run();
  const uploaded = d.files.get(font);
  assert.equal(uploaded.type, 'font/otf');
  assert.equal(uploaded.encoding, 'gzip');
  assert.equal(uploaded.cache, immutable);
  assert.deepEqual(gunzipSync(uploaded.data), original);
  assert.deepEqual(readFileSync(join(d.directory, font)), original);
  for (const [key, type] of assets) {
    const file = d.files.get(key);
    assert.equal(file.cache, immutable);
    assert.equal(file.type, type);
    assert.equal(file.encoding, undefined);
    assert.equal(file.data.toString(), key);
  }
  for (const key of ordinary) assert.equal(d.files.get(key).cache, '');
  d.run();
  assert.deepEqual(d.writes, []);
  uploaded.encoding = undefined;
  d.run();
  assert.deepEqual(d.writes, [['PUT', font]]);
  assert.equal(d.files.get(font).encoding, 'gzip');
});

test('rebuilds publish only changed bytes or cache policies and prune retired assets once', t => {
  const d = deployment(t);
  const font = 'fonts/title.' + 'a'.repeat(64) + '.otf';
  const retired = 'css/old.' + 'b'.repeat(64) + '.css';
  const shard = 'pagefind/index/ru_0123456.pf_index';
  const mermaid = 'js/mermaid/mermaid.esm.min.mjs';
  const chunk = 'js/mermaid/chunks/mermaid.esm.min/chunk-QWERTY12.mjs';
  for (const key of [font, shard, manifest, mermaid, chunk]) d.local(key, key);
  d.seed(font, font);
  d.seed(manifest, manifest);
  d.seed(retired, 'old stylesheet');
  d.seed('withdrawn/index.html', 'old page');
  d.run();
  assert.equal(d.files.get(font).cache, immutable);
  assert.equal(d.files.get(manifest).cache, 'no-cache');
  const keys = d.writes.map(([, key]) => key);
  assert.ok(keys.includes(chunk) && keys.indexOf(chunk) < keys.indexOf(mermaid));
  assert.ok(keys.indexOf(mermaid) < keys.indexOf('index.html'));
  assert.ok(keys.indexOf(shard) < keys.indexOf(manifest));
  assert.ok(keys.indexOf(manifest) < keys.indexOf('index.html'));
  assert.ok(keys.indexOf('index.html') < keys.indexOf('withdrawn/index.html'));
  assert.ok(d.files.has(retired));
  assert.ok(JSON.parse(d.files.get(state).data)[retired] > 0);
  utimesSync(join(d.directory, 'index.html'), new Date(), new Date());
  d.run();
  assert.deepEqual(d.writes, []);
  d.local('index.html', 'INDEX.HTML');
  d.run();
  assert.deepEqual(d.writes, [['PUT', 'index.html']]);
  d.seed(state, JSON.stringify({ [retired]: 1 }));
  d.run();
  assert.deepEqual(d.writes, [['DELETE', retired], ['PUT', state]]);
  d.run();
  assert.deepEqual(d.writes, []);
});

test('a failed shard upload can be retried without publishing a broken search index', t => {
  const d = deployment(t);
  const shard = 'pagefind/index/ru_0123456.pf_index';
  d.seed(manifest, 'old manifest');
  d.seed('index.html', 'old content');
  d.local(manifest, 'new manifest');
  d.local(shard, 'new index');
  assert.throws(() => d.run(shard), /upload interrupted/);
  assert.equal(d.files.get(manifest).data.toString(), 'old manifest');
  assert.equal(d.files.get('index.html').data.toString(), 'old content');
  d.run();
  assert.equal(d.files.get(shard).data.toString(), 'new index');
  assert.equal(d.files.get(manifest).data.toString(), 'new manifest');
  assert.equal(d.files.get('index.html').data.toString(), 'index.html');
});

test('a failed search manifest upload leaves live pages and old assets available for a retry', t => {
  const d = deployment(t);
  d.local(manifest, 'new manifest');
  d.local('js/new.js', 'dependency');
  d.seed('index.html', 'old content');
  d.seed('js/old.js', 'old dependency');
  assert.throws(() => d.run(manifest), /upload interrupted/);
  assert.deepEqual(d.writes, [['PUT', 'js/new.js']]);
  assert.equal(d.files.get('index.html').data.toString(), 'old content');
  assert.ok(d.files.has('js/old.js'));
  d.run();
  assert.deepEqual(d.writes[0], ['PUT', manifest]);
  assert.deepEqual(d.writes.at(-1), ['DELETE', 'js/old.js']);
  assert.ok(!d.files.has(state));
});

test('multipart and opaque ETags skip unchanged data and detect equal-size edits', t => {
  const d = deployment(t);
  const part = Buffer.alloc(8 * 1024 * 1024, 97);
  const tail = Buffer.from('end');
  const data = Buffer.concat([part, tail]);
  const tag = md5(Buffer.from(md5(part) + md5(tail), 'hex')) + '-2';
  d.seed('bulk.csv', data, '', tag);
  d.local('bulk.csv', data);
  d.seed('opaque.bin', 'old', '', 'opaque-tag');
  d.local('opaque.bin', 'old');
  d.run();
  assert.deepEqual(d.downloads, ['opaque.bin']);
  assert.ok(!d.writes.some(([, key]) => ['bulk.csv', 'opaque.bin'].includes(key)));
  data[0]++;
  d.local('bulk.csv', data);
  d.local('opaque.bin', 'new');
  d.run();
  assert.deepEqual(d.writes.map(([, key]) => key).sort(), ['bulk.csv', 'opaque.bin']);
});

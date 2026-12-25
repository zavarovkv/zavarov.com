// Run after validating the production build. Keep recently retired fingerprinted
// assets addressable while cached HTML ages out. The bucket is public site output only.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const stateKey = '.deploy/retired-assets.json';
const week = 7 * 24 * 60 * 60 * 1000;
const fingerprinted = /^(?:[\w-]+\/)*[\w.-]+\.[a-f0-9]{64}\.(?:css|js|woff2?|otf|ttf)$/;
const mermaidEntry = 'js/mermaid/mermaid.esm.min.mjs';
const mermaidChunk = /^js\/mermaid\/chunks\/mermaid\.esm\.min\/[\w.-]+-[A-Z0-9]{8}\.mjs$/;
const pagefindManifest = 'pagefind/pagefind-entry.json';
const pagefindMeta = /^pagefind\/pagefind\.[a-zA-Z0-9-]+_[a-f0-9]{7,64}\.pf_meta$/;
const pagefindShard = /^pagefind\/(index|fragment|filter)\/[a-zA-Z0-9-]+_[a-f0-9]{7,64}\.pf_\1$/;
const immutableCache = 'public, max-age=31536000, immutable';
const contentTypes = {
  '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json',
  '.otf': 'font/otf', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

export function retainedAssets(remoteKeys, existsInBuild, previous, now) {
  const keep = {};
  for (const key of remoteKeys) {
    if (existsInBuild(key) || !(fingerprinted.test(key) || mermaidChunk.test(key) || pagefindMeta.test(key) || pagefindShard.test(key))) continue;
    const retired = previous[key] ?? now;
    if (!Number.isSafeInteger(retired) || retired < 0) throw new Error('Invalid retention timestamp');
    if (now - retired < week) keep[key] = retired;
  }
  return keep;
}

function runAws(args, input) {
  return execFileSync('aws', ['--endpoint-url=https://storage.yandexcloud.net', ...args],
    { encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], input, maxBuffer: 16 * 1024 * 1024 });
}

function publishOrder(key) {
  if (key.endsWith('.html')) return 2;
  return key === pagefindManifest || key === mermaidEntry ? 1 : 0;
}

const md5 = bytes => createHash('md5').update(bytes).digest();

function sameContent(path, url, object, aws, encoded) {
  if (!object || object.size !== (encoded?.length ?? statSync(path).size)) return false;
  const bytes = encoded ?? readFileSync(path);
  if (/^[a-f0-9]{32}$/.test(object.tag)) return md5(bytes).toString('hex') === object.tag;

  // Yandex combines the binary MD5s of the parts. AWS CLI uses 8 MiB parts by default.
  const partSize = 8 * 1024 * 1024;
  const partCount = Math.ceil(bytes.length / partSize);
  if (object.tag.endsWith('-' + partCount)) {
    const combined = createHash('md5');
    for (let i = 0; i < bytes.length; i += partSize) combined.update(md5(bytes.subarray(i, i + partSize)));
    if (combined.digest('hex') + '-' + partCount === object.tag) return true;
  }
  // Other uploaders can use different part boundaries or opaque tags.
  const temp = mkdtempSync(join(tmpdir(), 'site-object-'));
  try {
    const downloaded = join(temp, 'object');
    aws(['s3', 'cp', url, downloaded, '--only-show-errors']);
    return bytes.equals(readFileSync(downloaded));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function publish(directory, bucket, aws = runAws) {
  if (!/^[a-z0-9][a-z0-9-]+[a-z0-9]$/.test(bucket ?? '')) throw new Error('Missing or invalid SITE_BUCKET');
  for (const file of ['index.html', 'account-layout.html', 'en/account-layout.html']) {
    if (!statSync(join(directory, file)).size) throw new Error('Empty build file: ' + file);
  }
  const objects = JSON.parse(aws(['s3api', 'list-objects-v2', '--bucket', bucket,
    '--query', 'Contents[].[Key,ETag,Size]', '--output', 'json'])) ?? [];
  const remote = new Map(objects.map(([key, tag, size]) => [key, { tag: tag.replaceAll('"', ''), size }]));
  const dest = 's3://' + bucket + '/';
  const state = dest + stateKey;
  const previous = remote.has(stateKey) ? JSON.parse(aws(['s3', 'cp', state, '-'])) : {};
  const files = new Map();
  for (const entry of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const key = relative(directory, path).split(sep).join('/');
    if (key === stateKey) throw new Error('Build contains reserved deployment state');
    files.set(key, path);
  }
  const keep = retainedAssets(remote.keys(), key => files.has(key), previous, Date.now());
  let uploaded = 0;
  let removed = 0;
  // Make every dependency available before switching the search manifest and HTML.
  for (const key of [...files.keys()].sort((a, b) => publishOrder(a) - publishOrder(b))) {
    const path = files.get(key);
    const immutable = fingerprinted.test(key);
    const cacheControl = immutable ? immutableCache : key === pagefindManifest ? 'no-cache' : '';
    const type = contentTypes[extname(key)];
    // Compare and upload the same wire bytes. Hugo's output and font hashes stay intact.
    const encoded = immutable && key.endsWith('.otf') ? gzipSync(readFileSync(path), { level: 9 }) : undefined;
    if (sameContent(path, dest + key, remote.get(key), aws, encoded)) {
      if (!cacheControl) continue;
      const [cache, mime, encoding] = JSON.parse(aws(['s3api', 'head-object', '--bucket', bucket, '--key', key,
        '--query', '[CacheControl,ContentType,ContentEncoding]', '--output', 'json']));
      if (cache === cacheControl && mime === type && encoding === (encoded ? 'gzip' : null)) continue;
    }
    const options = cacheControl ? ['--cache-control', cacheControl, '--content-type', type] : [];
    if (encoded) options.push('--content-encoding', 'gzip');
    aws(['s3', 'cp', encoded ? '-' : path, dest + key, '--no-follow-symlinks', '--only-show-errors', ...options], encoded);
    uploaded++;
  }
  for (const key of remote.keys()) {
    if (key === stateKey || files.has(key) || Object.hasOwn(keep, key)) continue;
    aws(['s3api', 'delete-object', '--bucket', bucket, '--key', key]);
    removed++;
  }
  // Also avoid a PUT for an empty or unchanged retention ledger.
  const stateChanged = Object.keys(keep).length !== Object.keys(previous).length ||
    Object.entries(keep).some(([key, timestamp]) => previous[key] !== timestamp);
  if (stateChanged) aws(['s3', 'cp', '-', state, '--content-type', 'application/json'], JSON.stringify(keep));
  console.log(`Published site: ${uploaded} uploaded, ${removed} removed, retention state ${stateChanged ? 'updated' : 'unchanged'}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) publish('public', process.env.SITE_BUCKET);

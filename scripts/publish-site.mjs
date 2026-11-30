// Run after validating the production build. Keep recently retired fingerprinted
// assets addressable while cached HTML ages out. The bucket is public site output only.
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, statSync } from 'node:fs';
import { extname, join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const stateKey = '.deploy/retired-assets.json';
const week = 7 * 24 * 60 * 60 * 1000;
const fingerprinted = /^(?:[\w-]+\/)*[\w.-]+\.[a-f0-9]{64}\.(?:css|js|woff2?|otf|ttf)$/;
const pagefindManifest = 'pagefind/pagefind-entry.json';
const pagefindMeta = /^pagefind\/pagefind\.[a-zA-Z0-9-]+_[a-f0-9]{7,64}\.pf_meta$/;
const pagefindShard = /^pagefind\/(index|fragment|filter)\/[a-zA-Z0-9-]+_[a-f0-9]{7,64}\.pf_\1$/;
const fontCache = 'public, max-age=31536000, immutable';

export function retainedAssets(remoteKeys, existsInBuild, previous, now) {
  const keep = {};
  for (const key of remoteKeys) {
    if (existsInBuild(key) || !(fingerprinted.test(key) || pagefindMeta.test(key) || pagefindShard.test(key))) continue;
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

export function publish(directory, bucket, aws = runAws) {
  if (!/^[a-z0-9][a-z0-9-]+[a-z0-9]$/.test(bucket ?? '')) throw new Error('Missing or invalid SITE_BUCKET');
  for (const file of ['index.html', 'account-layout.html', 'en/account-layout.html']) {
    if (!statSync(join(directory, file)).size) throw new Error('Empty build file: ' + file);
  }
  const keys = JSON.parse(aws(['s3api', 'list-objects-v2', '--bucket', bucket, '--query', 'Contents[].Key', '--output', 'json'])) ?? [];
  const dest = 's3://' + bucket + '/';
  const state = dest + stateKey;
  const previous = keys.includes(stateKey) ? JSON.parse(aws(['s3', 'cp', state, '-'])) : {};
  const keep = retainedAssets(keys, key => existsSync(join(directory, key)), previous, Date.now());

  const fonts = globSync('**/*.{woff,woff2,otf,ttf}', { cwd: directory })
    .map(path => path.split(sep).join('/')).filter(key => fingerprinted.test(key));
  for (const key of fonts) {
    // A matching object can predate the cache policy. Sync alone skips metadata-only changes.
    if (keys.includes(key) && aws(['s3api', 'head-object', '--bucket', bucket, '--key', key,
      '--query', 'CacheControl', '--output', 'text']).trim() === fontCache) continue;
    aws(['s3', 'cp', join(directory, key), dest + key, '--no-follow-symlinks', '--only-show-errors',
      '--content-type', 'font/' + extname(key).slice(1), '--cache-control', fontCache]);
  }
  const sync = ['s3', 'sync', directory, dest, '--no-follow-symlinks', '--only-show-errors',
    ...fonts.flatMap(key => ['--exclude', key])];
  aws([...sync, '--exclude', '*.html', '--exclude', pagefindManifest]);
  const hasManifest = existsSync(join(directory, pagefindManifest));
  if (hasManifest) {
    // Metadata and shards are available before any browser can discover this generation.
    aws(['s3', 'cp', join(directory, pagefindManifest), dest + pagefindManifest,
      '--content-type', 'application/json', '--cache-control', 'no-cache', '--only-show-errors']);
  }
  const exclusions = [stateKey, ...Object.keys(keep)];
  if (hasManifest) exclusions.push(pagefindManifest);
  aws([...sync, '--delete', ...exclusions.flatMap(key => ['--exclude', key])]);
  aws(['s3', 'cp', '-', state, '--content-type', 'application/json'], JSON.stringify(keep));
  console.log('Published site. Retained previous assets: ' + Object.keys(keep).length);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) publish('public', process.env.SITE_BUCKET);

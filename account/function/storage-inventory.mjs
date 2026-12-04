import { DOMParser, onErrorStopParsing } from '@xmldom/xmldom';

// Cache only object metadata. Event membership and download permissions are read live.
const cache = new Map();
const ttl = 60_000;

async function readObjects(bucket, token) {
  const url = new URL('https://storage.yandexcloud.net/' + bucket);
  url.search = new URLSearchParams({ 'list-type': '2', 'encoding-type': 'url' });
  const objects = [];
  const signal = AbortSignal.timeout(6000);
  const seen = new Set();
  for (;;) {
    const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal });
    if (!response.ok) throw new Error('Storage listing failed (HTTP ' + response.status + ')');
    const xml = new DOMParser({ onError: onErrorStopParsing }).parseFromString(await response.text(), 'application/xml');
    const root = xml.documentElement;
    const field = (node, tag) => node.getElementsByTagName(tag)[0]?.textContent;
    if (root.tagName !== 'ListBucketResult') throw new Error('Invalid storage listing');
    const encoded = field(root, 'EncodingType') === 'url';
    for (const entry of root.getElementsByTagName('Contents')) {
      const key = field(entry, 'Key');
      const added = Date.parse(field(entry, 'LastModified'));
      const size = Number(field(entry, 'Size')?.trim() || NaN);
      if (!key || !Number.isFinite(added)) throw new Error('Invalid storage object');
      // Yandex form-encodes spaces as + and literal plus signs as %2B.
      objects.push({ key: encoded ? decodeURIComponent(key.replaceAll('+', ' ')) : key, added,
        size: Number.isSafeInteger(size) && size >= 0 ? size : null });
    }
    const truncated = field(root, 'IsTruncated');
    if (truncated === 'false') return objects;
    const next = field(root, 'NextContinuationToken');
    if (truncated !== 'true' || !next || seen.has(next)) throw new Error('Invalid storage cursor');
    seen.add(next);
    url.searchParams.set('continuation-token', next);
  }
}

export async function listMaterialObjects(bucket, token) {
  const cached = cache.get(bucket);
  if (cached && Date.now() < cached.expires) return cached.result;
  const result = readObjects(bucket, token);
  cache.set(bucket, { result, expires: Date.now() + ttl });
  try { return await result; }
  catch (error) {
    cache.delete(bucket);
    throw error;
  }
}

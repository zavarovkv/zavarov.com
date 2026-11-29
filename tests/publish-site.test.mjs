import assert from 'node:assert/strict';
import test from 'node:test';
import { retainedAssets } from '../scripts/publish-site.mjs';

test('cached shell assets have seven days from retirement, including the first deployment and rollbacks', () => {
  const hash = 'a'.repeat(64);
  const keys = ['css/main.min.' + hash + '.css', 'js/main.min.' + hash + '.js', 'fonts/story/regular.' + hash + '.otf'];
  const remote = [...keys, 'withdrawn/index.html', 'data/removed.csv', 'fonts/../other.' + hash + '.otf'];
  const day = 86400000;
  const old = retainedAssets(remote, () => false, {}, day);
  assert.deepEqual(Object.keys(old), keys);
  assert.deepEqual(retainedAssets(remote, () => false, old, 7 * day), old);
  assert.deepEqual(retainedAssets(remote, () => false, old, 8 * day), {});
  const rollback = retainedAssets(remote, key => key === keys[0], old, 3 * day);
  assert.equal(rollback[keys[0]], undefined);
  assert.equal(retainedAssets(remote, () => false, rollback, 4 * day)[keys[0]], 4 * day);
});

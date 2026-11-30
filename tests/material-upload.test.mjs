import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { materialUpload, publishFile } from '../account/upload-material.mjs';

test('publishing retries the reserved recording and never binds its audience to new bytes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'publish-recording-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'recording.mp4');
  const material = { id: 'strategy', file, title: 'Strategy' };
  let reserved;
  let published;
  let uploads = 0;
  const admin = {
    reserve(id, key) {
      assert.equal(id, material.id);
      if (reserved && reserved !== key) throw new Error('ID already reserved');
      reserved = key;
    },
    publish(item) { published = item; },
  };
  const storage = async (snapshot, key, digest, size) => {
    assert.equal(key, reserved);
    assert.equal(digest, createHash('sha256').update('first').digest('hex'));
    assert.equal(size, 5);
    // Editing the source while the CLI is transferring it must not change the snapshot.
    await writeFile(file, 'other');
    assert.equal(await readFile(snapshot, 'utf8'), 'first');
    if (++uploads === 1) throw new Error('Transfer interrupted');
  };
  await writeFile(file, 'first');
  await assert.rejects(publishFile(admin, storage, material), /interrupted/);
  assert.equal(published, undefined);
  await assert.rejects(publishFile(admin, storage, material), /already reserved/);
  await writeFile(file, 'first');
  await publishFile(admin, storage, material);
  assert.equal(uploads, 2);
  assert.equal(published.objectKey, reserved);
});

test('a retry accepts only an existing object with the expected size and digest', async t => {
  const digest = 'a'.repeat(64);
  const key = 'objects/sha256/' + digest;
  const upload = materialUpload('private-test-bucket', 'test-token');
  let response = new Response(null, { headers: { 'x-amz-meta-sha256': digest, 'content-length': '5' } });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://storage.yandexcloud.net/private-test-bucket/' + key);
    assert.equal(init.method, 'HEAD');
    return response;
  });
  await upload('unused.mp4', key, digest, 5);
  await assert.rejects(upload('unused.mp4', key, digest, 6), /does not match/);
  response = new Response(null, { status: 403 });
  await assert.rejects(upload('unused.mp4', key, digest, 5), /403/);
});

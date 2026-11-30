// A private snapshot keeps hashing and multipart upload on exactly the same bytes.
import { createHash } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdtemp, rm, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

export async function publishFile(admin, storage, { id, file, title, titleEn }) {
  const directory = await mkdtemp(join(tmpdir(), 'consultation-material-'));
  try {
    const snapshot = join(directory, basename(file));
    await copyFile(file, snapshot, constants.COPYFILE_FICLONE);
    const size = (await stat(snapshot)).size;
    if (!size) throw new Error('The material file is empty');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(snapshot)) hash.update(chunk);
    const digest = hash.digest('hex');
    const objectKey = 'objects/sha256/' + digest;
    await admin.reserve(id, objectKey);
    await storage(snapshot, objectKey, digest, size);
    await admin.publish({ id, objectKey, title, titleEn });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export function materialUpload(bucket, iam) {
  return async (file, key, digest, size) => {
    const url = 'https://storage.yandexcloud.net/' + bucket + '/' + key;
    const response = await fetch(url, { method: 'HEAD', headers: { Authorization: 'Bearer ' + iam },
      redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (response.ok) {
      if (response.headers.get('x-amz-meta-sha256') !== digest || response.headers.get('content-length') !== String(size)) {
        throw new Error('Stored material does not match the local file');
      }
      return;
    }
    if (response.status !== 404) throw new Error('Cannot inspect the material (HTTP ' + response.status + ')');
    // Concurrent publishers of this key have identical snapshots. The CLI streams
    // large recordings using multipart upload and infers MIME from the local name.
    const filename = encodeURIComponent(basename(file)).replace(/['()*]/g, char => '%' + char.charCodeAt(0).toString(16));
    execFileSync('yc', ['storage', 's3', 'cp', file, 's3://' + bucket + '/' + key,
      '--metadata', 'sha256=' + digest, '--content-disposition', "inline; filename*=UTF-8''" + filename,
      '--only-show-errors'], { stdio: 'inherit' });
  };
}

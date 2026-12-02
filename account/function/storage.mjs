import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { fileURLToPath } from 'node:url';

const definition = loadSync(fileURLToPath(new URL('presign.proto', import.meta.url)));
const { PresignService } = grpc.loadPackageDefinition(definition).yandex.cloud.storage.v1;
const client = new PresignService('storage.api.cloud.yandex.net:443', grpc.credentials.createSsl());

export async function signMaterial(bucket, objectKey, iamToken, method = 'GET') {
  const metadata = new grpc.Metadata();
  metadata.set('authorization', 'Bearer ' + iamToken);
  const request = { bucketName: bucket, objects: [{ name: objectKey, method, expires: method === 'PUT' ? 900 : 7200 }] };
  const result = await new Promise((resolve, reject) => {
    client.create(request, metadata, { deadline: Date.now() + 6000 }, (error, value) => error ? reject(error) : resolve(value));
  });
  const url = new URL(result.urls[0]);
  if (url.protocol !== 'https:' || ![bucket + '.storage.yandexcloud.net', 'storage.yandexcloud.net'].includes(url.hostname)) {
    throw new Error('Unexpected Object Storage origin');
  }
  return url.href;
}

export async function verifyUpload(bucket, key, size, video, iamToken) {
  const path = key.split('/').map(encodeURIComponent).join('/');
  const response = await fetch('https://storage.yandexcloud.net/' + bucket + '/' + path, {
    method: 'HEAD', headers: { Authorization: 'Bearer ' + iamToken }, redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error('Storage verification failed');
  return Number(response.headers.get('content-length')) === size && (!video || response.headers.get('content-type')?.startsWith('video/') === true);
}

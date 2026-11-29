import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { fileURLToPath } from 'node:url';

const definition = loadSync(fileURLToPath(new URL('presign.proto', import.meta.url)));
const { PresignService } = grpc.loadPackageDefinition(definition).yandex.cloud.storage.v1;
const client = new PresignService('storage.api.cloud.yandex.net:443', grpc.credentials.createSsl());

export async function signMaterial(bucket, objectKey, iamToken) {
  const metadata = new grpc.Metadata();
  metadata.set('authorization', 'Bearer ' + iamToken);
  const request = { bucketName: bucket, objects: [{ name: objectKey, method: 'GET', expires: 7200 }] };
  const result = await new Promise((resolve, reject) => {
    client.create(request, metadata, { deadline: Date.now() + 6000 }, (error, value) => error ? reject(error) : resolve(value));
  });
  const url = new URL(result.urls[0]);
  if (url.protocol !== 'https:' || ![bucket + '.storage.yandexcloud.net', 'storage.yandexcloud.net'].includes(url.hostname)) {
    throw new Error('Unexpected Object Storage origin');
  }
  return url.href;
}

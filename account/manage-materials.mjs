// Operator command. Keep the private attendee file outside the repository.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { accountId, normalizeEmail } from './function/identity.mjs';
import { materialIdPattern } from './function/materials.mjs';
import { documentAPI } from './function/store.mjs';
import { materialAdmin } from './material-admin.mjs';

async function main() {
  const [action, id, ...args] = process.argv.slice(2);
  const publish = action === 'publish';
  if (!materialIdPattern.test(id ?? '') || !(publish ? args.length === 2 || args.length === 3
    : ['grant', 'revoke'].includes(action) && args.length === 1)) {
    throw new Error('Usage: publish ID OBJECT_KEY RU_TITLE [EN_TITLE] | grant ID EMAIL_FILE | revoke ID EMAIL_FILE');
  }
  if (!process.env.DOCUMENT_API_ENDPOINT) throw new Error('Set DOCUMENT_API_ENDPOINT');
  const iam = execFileSync('yc', ['iam', 'create-token'], { encoding: 'utf8' }).trim();
  const admin = materialAdmin(documentAPI(process.env.DOCUMENT_API_ENDPOINT, iam));
  if (publish) {
    const [objectKey, title, titleEn] = args;
    if (Buffer.byteLength(objectKey) > 1024 || objectKey.split('/').some(s => !s || s === '.' || s === '..') ||
        [title, ...(titleEn === undefined ? [] : [titleEn])].some(s => !s.trim() || s.length > 240)) {
      throw new Error('Check the object key and titles (1–240 characters)');
    }
    const bucket = process.env.MATERIALS_BUCKET;
    if (!bucket || !/^[a-z0-9-]+$/.test(bucket)) throw new Error('Set MATERIALS_BUCKET to the private bucket name');
    const url = 'https://storage.yandexcloud.net/' + bucket + '/' + objectKey.split('/').map(encodeURIComponent).join('/');
    const object = await fetch(url, { method: 'HEAD', headers: { Authorization: 'Bearer ' + iam }, redirect: 'error', signal: AbortSignal.timeout(6000) });
    if (!object.ok) throw new Error('Cannot read the uploaded object (HTTP ' + object.status + ')');
    await admin.publish({ id, objectKey, title, titleEn });
    console.log('Published ' + id);
    return;
  }
  const recipients = new Set();
  const lines = (await readFile(args[0], 'utf8')).split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    const email = normalizeEmail(line);
    if (!email) throw new Error('Invalid email on line ' + (index + 1));
    recipients.add(accountId(email));
  }
  if (!recipients.size) throw new Error('The participant file is empty');
  let applied = 0;
  try {
    for (const owner of recipients) {
      await admin.changeAccess(id, owner, action === 'grant');
      applied++;
    }
  } catch (error) {
    throw new Error(`Processed ${applied}/${recipients.size}. The command can be safely repeated. ${error.code ?? error.message}`);
  }
  console.log(`${action} ${id}: ${applied} account(s)`);
}
main().catch(error => {
  console.error(error.code ?? error.message);
  process.exitCode = 1;
});

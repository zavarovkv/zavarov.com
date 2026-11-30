// Operator command. Keep the private attendee file outside the repository.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { accountId, normalizeEmail } from './function/identity.mjs';
import { materialIdPattern } from './function/materials.mjs';
import { documentAPI } from './function/store.mjs';
import { materialAdmin } from './material-admin.mjs';
import { materialUpload, publishFile } from './upload-material.mjs';

async function main() {
  const [action, id, ...args] = process.argv.slice(2);
  const publish = action === 'publish';
  const arity = { publish: [2, 3], rename: [1, 2], grant: [1], revoke: [1] };
  if (!materialIdPattern.test(id ?? '') || !Object.hasOwn(arity, action) || !arity[action].includes(args.length)) {
    throw new Error('Usage: publish ID LOCAL_FILE RU_TITLE [EN_TITLE] | rename ID RU_TITLE [EN_TITLE] | grant ID EMAIL_FILE | revoke ID EMAIL_FILE');
  }
  if (!process.env.DOCUMENT_API_ENDPOINT) throw new Error('Set DOCUMENT_API_ENDPOINT');
  const iam = execFileSync('yc', ['iam', 'create-token'], { encoding: 'utf8' }).trim();
  const admin = materialAdmin(documentAPI(process.env.DOCUMENT_API_ENDPOINT, iam));
  if (publish || action === 'rename') {
    const [title, titleEn] = publish ? args.slice(1) : args;
    if ([title, ...(titleEn === undefined ? [] : [titleEn])].some(s => !s.trim() || s.length > 240)) {
      throw new Error('Titles must have 1–240 characters');
    }
    if (publish) {
      const bucket = process.env.MATERIALS_BUCKET;
      if (!bucket || !/^[a-z0-9-]+$/.test(bucket)) throw new Error('Set MATERIALS_BUCKET to the private bucket name');
      await publishFile(admin, materialUpload(bucket, iam), { id, file: args[0], title, titleEn });
    } else {
      await admin.rename(id, title, titleEn);
    }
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

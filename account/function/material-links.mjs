import { accountId, hash, normalizeEmail } from './identity.mjs';
import { catalogKey, grantUpdate } from './materials.mjs';
import { table } from './store.mjs';

export function httpsAddress(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^https:\/\//i.test(value) || /[\s\\]/u.test(value)) return null;
  const url = URL.parse(value);
  return url && url.href.length <= 4096 && !url.username && !url.password ? url.href : null;
}

export function readLinkForm(fields) {
  const url = httpsAddress(fields.url);
  if (!url) return { error: 'url' };
  if (!fields.title || fields.title.length > 240) return { error: 'title' };
  if (fields.titleEn.length > 240) return { error: 'titleEn' };
  const emails = fields.recipients.split(/[\s,;]+/).filter(Boolean).map(normalizeEmail);
  if (!emails.length || emails.some(email => !email)) return { error: 'recipients' };
  return { url, title: fields.title, titleEn: fields.titleEn, owners: emails.map(accountId) };
}

export async function publishLink(call, { url, title, titleEn, owners }, adminOwner) {
  // Repeat submissions address the same material; a separately titled link can have its own audience.
  const id = 'link-' + hash(JSON.stringify([url, title, titleEn]));
  const catalog = { Update: {
    TableName: table, Key: catalogKey(id),
    ConditionExpression: 'attribute_not_exists(id) OR #url = :url',
    UpdateExpression: 'SET #url = :url, title = if_not_exists(title, :title)' +
      (titleEn ? ', titleEn = if_not_exists(titleEn, :en)' : ''),
    ExpressionAttributeNames: { '#url': 'externalUrl' },
    ExpressionAttributeValues: { ':url': { S: url }, ':title': { S: title }, ...(titleEn && { ':en': { S: titleEn } }) },
  } };
  const audience = [...new Set([adminOwner, ...owners])];
  // Reserve one operation per transaction for the catalog. Each batch is safe to retry.
  for (let i = 0; i < audience.length; i += 24) {
    const grants = audience.slice(i, i + 24).map(owner => ({ Update: grantUpdate(id, owner) }));
    await call('TransactWriteItems', { TransactItems: [catalog, ...grants] });
  }
}

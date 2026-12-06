import { randomUUID } from 'node:crypto';
import { accountId, hash, normalizeEmail } from './identity.mjs';
import { httpsAddress } from './material-links.mjs';
import { directoryTable } from './directory.mjs';
import { batchGet } from './batch-get.mjs';
import { noticeJob } from './event-notices.mjs';
import { table } from './store.mjs';

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const maxUploadBytes = 5_000_000_000;
const key = id => ({ id: { S: 'event:' + id } });
const decode = row => row?.document ? JSON.parse(row.document.S) : null;
const membership = (owner, id) => ({ directoryGroup: { S: 'events:' + owner }, directoryOrder: { S: id } });
export const eventTypes = ['seminar', 'consultation'];
export const blankEvent = () => ({ id: randomUUID(), revision: '', type: 'seminar', title: '', message: '', recipients: [], video: null, files: [], links: [] });
export const objectKey = (id, asset) => 'events/' + id + '/' + asset.id + '/' + asset.name;
export const linkId = url => hash(url);
export const canRead = (item, owner, admin) => item && (owner === admin || item.recipients.some(email => accountId(email) === owner));

export function validUpload(asset) {
  return typeof asset?.name === 'string' && asset.name.length > 0 && asset.name.length <= 240 &&
    !/[\x00-\x1f\x7f/\\]/.test(asset.name) && !['.', '..'].includes(asset.name) &&
    Number.isSafeInteger(asset.size) && asset.size > 0 && asset.size <= maxUploadBytes;
}
function attachment(raw) {
  let asset;
  try { asset = JSON.parse(raw); } catch { return null; }
  return validUpload(asset) && uuid.test(asset.id) ? { id: asset.id, name: asset.name, size: asset.size } : null;
}

export function readEventForm(form) {
  const field = name => (form.get(name) ?? '').trim();
  const labels = form.getAll('linkTitle');
  const links = form.getAll('url').map((url, i) => ({ url: url.trim(), title: (labels[i] ?? '').trim() }))
    .filter(link => link.url || link.title);
  const event = {
    id: field('id'), revision: field('revision'), type: field('type'), title: field('title'),
    message: field('message').replace(/\r\n?/g, '\n'),
    recipients: field('recipients').split(/[\s,;]+/).filter(Boolean),
    video: null, files: [], links,
  };
  const problem = (error, linkIndex) => ({ event, error, linkIndex });
  const video = form.getAll('videoAsset');
  const files = form.getAll('fileAsset');
  event.video = video.length ? attachment(video[0]) : null;
  event.files = files.map(attachment).filter(Boolean);
  if (!uuid.test(event.id) || (event.revision && !uuid.test(event.revision))) return problem('conflict');
  if (!eventTypes.includes(event.type)) return problem('type');
  if (!event.title || event.title.length > 240 || /[\x00-\x1f\x7f]/.test(event.title)) return problem('title');
  if (event.recipients.some(email => !normalizeEmail(email))) return problem('recipients');
  event.recipients = [...new Set(event.recipients.map(normalizeEmail))].sort();
  if (event.recipients.length > 500) return problem('audience');
  if (video.length > 1 || (video.length && !event.video)) return problem('video');
  if (files.length !== event.files.length || files.length > 50) return problem('files');
  const ids = [...event.files, ...(event.video ? [event.video] : [])].map(asset => asset.id);
  if (new Set(ids).size !== ids.length) return problem('files');
  if (links.length > 50) return problem('linkLimit');
  for (const [index, link] of links.entries()) {
    if (!httpsAddress(link.url)) return problem('links', index);
    if (link.title.length > 240) return problem('linkTitle', index);
  }
  event.links = links.map(link => ({ title: link.title, url: httpsAddress(link.url) }));
  return { event };
}

// Membership rows find candidate events. Only the current event document grants access,
// including when an edit races another edit or fails partway through indexing a seminar.
export function eventStore(call) {
  const readRow = async id => (await call('GetItem', { TableName: table, Key: key(id), ConsistentRead: true })).Item;
  const get = async id => decode(await readRow(id));
  const catalog = 'all';
  const catalogReady = '!ready';
  async function listIds(group) {
    const ids = [];
    let cursor;
    do {
      const result = await call('Query', {
        TableName: directoryTable, ConsistentRead: true, KeyConditionExpression: 'directoryGroup = :group',
        ExpressionAttributeValues: { ':group': { S: 'events:' + group } }, ...(cursor && { ExclusiveStartKey: cursor }),
      });
      ids.push(...result.Items.map(row => row.directoryOrder.S));
      cursor = result.LastEvaluatedKey;
    } while (cursor && Object.keys(cursor).length);
    return ids;
  }

  // Older versions only indexed the creator and participants. Rebuild once from
  // live documents. New saves publish their catalog row in the same transaction.
  async function backfillCatalog() {
    let cursor;
    do {
      const page = await call('Scan', { TableName: table, ConsistentRead: true, ProjectionExpression: 'id',
        FilterExpression: 'begins_with(id, :prefix) AND attribute_exists(#doc)',
        ExpressionAttributeNames: { '#doc': 'document' }, ExpressionAttributeValues: { ':prefix': { S: 'event:' } },
        ...(cursor && { ExclusiveStartKey: cursor }),
      });
      for (const { id } of page.Items) {
        const eventId = id.S.slice('event:'.length);
        try {
          await call('TransactWriteItems', { TransactItems: [
            { ConditionCheck: { TableName: table, Key: { id }, ConditionExpression: 'attribute_exists(#doc)',
              ExpressionAttributeNames: { '#doc': 'document' } } },
            { Put: { TableName: directoryTable, Item: membership(catalog, eventId) } },
          ] });
        } catch (error) {
          if (error.code !== 'TransactionCanceledException' || (await readRow(eventId))?.document) throw error;
        }
      }
      cursor = page.LastEvaluatedKey;
    } while (cursor && Object.keys(cursor).length);
    await call('PutItem', { TableName: directoryTable, Item: membership(catalog, catalogReady) });
  }

  async function list(owner, admin) {
    const group = owner === admin ? catalog : owner;
    let ids = await listIds(group);
    if (group === catalog && !ids.includes(catalogReady)) {
      await backfillCatalog();
      ids = await listIds(group);
    }
    const keys = ids.filter(id => id !== catalogReady).map(key);
    return (await batchGet(call, table, keys)).map(decode).filter(event => canRead(event, owner, admin))
      .sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  }

  const indexOwner = (owner, id) => ({ Put: { TableName: directoryTable, Item: membership(owner, id) } });

  // Large grants exceed one transaction. Each batch removes its own durable
  // checkpoint. A retry or the notice worker can finish after interruption.
  async function finishIndex(row) {
    const pending = row?.pendingMembers?.SS ?? [];
    for (let i = 0; i < pending.length; i += 24) {
      const batch = pending.slice(i, i + 24);
      const id = row.id.S.slice('event:'.length);
      try {
        await call('TransactWriteItems', { TransactItems: [
          ...batch.map(owner => indexOwner(owner, id)),
          { Update: { TableName: table, Key: key(id), UpdateExpression: 'DELETE pendingMembers :batch',
            ConditionExpression: 'attribute_exists(#doc)', ExpressionAttributeNames: { '#doc': 'document' },
            ExpressionAttributeValues: { ':batch': { SS: batch } } } },
        ] });
      } catch (error) {
        if (error.code !== 'TransactionCanceledException' || (await readRow(id))?.document) throw error;
        return;
      }
    }
  }

  async function getForNotices(id) {
    const row = await readRow(id);
    await finishIndex(row);
    return decode(row);
  }
  async function save(input, verify, language, notify) {
    const { revision, ...content } = input;
    const digest = hash(JSON.stringify(content));
    const row = await readRow(input.id);
    if (row?.deletedRevision) return 'conflict';
    const previous = decode(row);
    // A retry after a lost response must not publish twice or overwrite a later edit.
    if (previous?.digest === digest) return finishIndex(row);
    if ((previous?.revision ?? '') !== revision) return 'conflict';
    const oldAssets = new Map([previous?.video, ...(previous?.files ?? [])].filter(Boolean).map(asset => [asset.id, asset]));
    const attachments = [input.video, ...input.files].filter(Boolean);
    for (let i = 0; i < attachments.length; i += 5) {
      const ready = await Promise.all(attachments.slice(i, i + 5).map(asset => {
        const old = oldAssets.get(asset.id);
        return old?.name === asset.name && old.size === asset.size && (input.video !== asset || previous.video?.id === asset.id)
          || verify(objectKey(input.id, asset), asset.size, input.video === asset);
      }));
      if (ready.includes(false)) return 'upload';
    }
    const next = randomUUID();
    // A withdrawn grant leaves a tombstone; restoring it must not notify a second time.
    const granted = { ...previous?.granted };
    const added = input.recipients.filter(email => !Object.hasOwn(granted, accountId(email)));
    for (const email of added) granted[accountId(email)] = next;
    const audience = new Set(input.recipients);
    for (const email of previous?.recipients ?? []) {
      if (!audience.has(email)) granted[accountId(email)] = '';
    }
    const owners = [...new Set([...(row?.pendingMembers?.SS ?? []), ...added.map(accountId)])];
    const now = Date.now();
    const previousLinks = new Map(previous?.links.map(link => [link.url, link.added]));
    const links = content.links.map(link => ({ ...link, added: previousLinks.has(link.url) ? previousLinks.get(link.url) : now }));
    const event = { ...content, links, digest, granted, revision: next, created: previous?.created ?? now };
    const record = { ...key(input.id), revision: { S: next }, document: { S: JSON.stringify(event) } };
    const indexes = previous ? [] : [indexOwner(catalog, input.id)];
    const notices = added.length ? [noticeJob(event, added, language)] : [];
    if (1 + indexes.length + notices.length + owners.length <= 25) {
      indexes.push(...owners.map(owner => indexOwner(owner, input.id)));
    } else {
      record.pendingMembers = { SS: owners };
    }
    try {
      await call('TransactWriteItems', { TransactItems: [{ Put: { TableName: table, Item: record,
        ConditionExpression: revision ? '#rev = :prev' : 'attribute_not_exists(id)',
        ...(revision && { ExpressionAttributeNames: { '#rev': 'revision' }, ExpressionAttributeValues: { ':prev': { S: revision } } }),
      } }, ...indexes, ...notices] });
    } catch (error) {
      if (error.code !== 'TransactionCanceledException') throw error;
      const current = await readRow(input.id);
      if (current?.deletedRevision) return 'conflict';
      const latest = decode(current);
      if (latest?.digest === digest) return finishIndex(current);
      if ((latest?.revision ?? '') !== revision) return 'conflict';
      throw error;
    }
    await finishIndex(record);
    if (added.length) {
      try { await notify(next); } catch { console.error('Event notification queue will retry'); }
    }
  }
  async function remove(id, revision, admin) {
    let row = await readRow(id);
    if (!row) return 'missing';
    if (row.revision?.S === revision) {
      const owners = [...new Set([catalog, admin, ...Object.keys(decode(row).granted)])];
      // Revoke access atomically; keep only the index keys still to clean up.
      const marker = { ...key(id), deletedRevision: { S: revision }, pendingOwners: { SS: owners } };
      try {
        await call('PutItem', { TableName: table, Item: marker, ConditionExpression: '#rev = :rev',
          ExpressionAttributeNames: { '#rev': 'revision' }, ExpressionAttributeValues: { ':rev': { S: revision } } });
        row = marker;
      } catch (error) {
        if (error.code !== 'ConditionalCheckFailedException') throw error;
        row = await readRow(id);
      }
    }
    if (row?.deletedRevision?.S !== revision) return 'conflict';
    const owners = row.pendingOwners?.SS ?? [];
    for (let i = 0; i < owners.length; i += 24) {
      const batch = owners.slice(i, i + 24);
      await call('TransactWriteItems', { TransactItems: [
        ...batch.map(owner => ({ Delete: { TableName: directoryTable, Key: membership(owner, id) } })),
        { Update: { TableName: table, Key: key(id), UpdateExpression: 'DELETE pendingOwners :batch',
          ExpressionAttributeValues: { ':batch': { SS: batch } } } },
      ] });
    }
    // The remaining marker prevents an old create request from recreating this event.
  }
  return { list, get, getForNotices, save, remove, backfillCatalog };
}

import { randomUUID } from 'node:crypto';
import { directoryTable } from './directory.mjs';
import { table } from './store.mjs';
import { PostboxRejection } from './mail.mjs';
import { accountId } from './identity.mjs';

const queue = { S: 'event-notices' };
const key = revision => ({ directoryGroup: queue, directoryOrder: { S: revision } });

// This row is committed in the same transaction as the event and its new audience.
export function noticeJob(event, recipients, language) {
  return { Put: { TableName: directoryTable, Item: { ...key(event.revision), eventId: { S: event.id },
    pending: { SS: recipients }, language: { S: language } } } };
}

// Claim before contacting Postbox. A timeout or a lost database acknowledgement
// must never send a second copy. Only a definite provider rejection releases the claim.
async function sendOnce(call, send, message) {
  const { item, recipient } = message;
  const Key = { id: { S: 'event-notice:' + item.id + ':' + accountId(recipient) } };
  try {
    await call('PutItem', { TableName: table, Item: Key, ConditionExpression: 'attribute_not_exists(id)' });
  } catch (error) {
    if (error.code === 'ConditionalCheckFailedException') return;
    throw error;
  }
  try {
    await send(message);
  } catch (error) {
    if (error instanceof PostboxRejection) {
      await call('DeleteItem', { TableName: table, Key });
      throw error;
    }
    console.error('Event email delivery unconfirmed; duplicate suppressed');
  }
}

export async function deliverEventNotices(call, get, delivery, revision, deadline = Date.now() + 10000) {
  async function deliver(job) {
    const owner = randomUUID();
    let row;
    try {
      const result = await call('UpdateItem', { TableName: directoryTable, Key: job, ReturnValues: 'ALL_NEW',
        UpdateExpression: 'SET #lease = :lease, leaseOwner = :owner',
        ConditionExpression: 'attribute_exists(pending) AND (attribute_not_exists(#lease) OR #lease < :now)',
        ExpressionAttributeNames: { '#lease': 'leaseUntil' },
        ExpressionAttributeValues: { ':lease': { N: String(Date.now() + 60000) }, ':now': { N: String(Date.now()) }, ':owner': { S: owner } },
      });
      row = result.Attributes;
    } catch (error) {
      if (error.code === 'ConditionalCheckFailedException') return;
      throw error;
    }
    const guard = { TableName: directoryTable, Key: job, ConditionExpression: 'leaseOwner = :owner',
      ExpressionAttributeValues: { ':owner': { S: owner } } };
    const pending = row.pending.SS;
    let remaining = pending.length;
    try {
      for (let i = 0; i < pending.length && Date.now() < deadline; i += 4) {
        const recipients = pending.slice(i, i + 4);
        const sent = await Promise.allSettled(recipients.map(async recipient => {
          await delivery.register(recipient);
          const event = await get(row.eventId.S);
          if (event?.granted[accountId(recipient)] === job.directoryOrder.S) {
            await sendOnce(call, delivery.send, { recipient, item: event, language: row.language.S });
          }
          return recipient;
        }));
        const done = sent.filter(result => result.status === 'fulfilled').map(result => result.value);
        if (done.length < recipients.length) console.error('Event notification pending retry');
        if (done.length === remaining) {
          await call('DeleteItem', guard);
          remaining = 0;
          return;
        }
        if (done.length) {
          await call('UpdateItem', { ...guard, UpdateExpression: 'DELETE pending :done',
            ExpressionAttributeValues: { ...guard.ExpressionAttributeValues, ':done': { SS: done } } });
          remaining -= done.length;
        }
      }
    } finally {
      if (remaining) await call('UpdateItem', { ...guard, UpdateExpression: 'REMOVE leaseOwner, leaseUntil' });
    }
  }
  if (revision) return deliver(key(revision));
  let cursor;
  do {
    const page = await call('Query', { TableName: directoryTable, ConsistentRead: true, Limit: 30,
      ProjectionExpression: 'directoryGroup, directoryOrder', KeyConditionExpression: 'directoryGroup = :group',
      ExpressionAttributeValues: { ':group': queue }, ...(cursor && { ExclusiveStartKey: cursor }) });
    for (const job of page.Items) {
      if (Date.now() >= deadline) return;
      await deliver(job);
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length);
}

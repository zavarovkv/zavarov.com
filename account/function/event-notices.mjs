import { randomUUID } from 'node:crypto';
import { directoryTable } from './directory.mjs';
import { PostboxRejection } from './mail.mjs';
import { accountId, hash } from './identity.mjs';

const queue = { S: 'event-notices' };
const jobSliceMs = 4000;
const key = revision => ({ directoryGroup: queue, directoryOrder: { S: revision } });

// This row is committed in the same transaction as the event and its new audience.
export function noticeJob(event, recipients, language) {
  return { Put: { TableName: directoryTable, Item: { ...key(event.revision), eventId: { S: event.id },
    pending: { SS: recipients }, language: { S: language } } } };
}

// Claim before contacting Postbox. A timeout or a lost database acknowledgement
// must never send a second copy. Only a definite provider rejection releases the claim.
async function sendOnce({ store, send }, message, rejected, rememberRejection) {
  if (rejected) await store.releaseInvitation(message, rejected);
  const token = await store.claimInvitation(message);
  if (!token) return;
  try {
    await send({ ...message, token });
  } catch (error) {
    if (error instanceof PostboxRejection) {
      const attempt = hash(token);
      // Save proof of a definite rejection if cleanup fails or its reply is lost.
      // The next worker can repeat cleanup for this attempt only.
      try { await store.releaseInvitation(message, attempt); }
      catch { await rememberRejection(attempt); }
      throw error;
    }
    console.error('Event email delivery unconfirmed; duplicate suppressed');
  }
}

export async function deliverEventNotices(call, get, delivery, revision, deadline = Date.now() + 10000) {
  const now = delivery.now ?? Date.now;
  async function deliver(job, until) {
    const owner = randomUUID();
    let row;
    try {
      const result = await call('UpdateItem', { TableName: directoryTable, Key: job, ReturnValues: 'ALL_NEW',
        UpdateExpression: 'SET #lease = :lease, leaseOwner = :owner',
        ConditionExpression: 'attribute_exists(pending) AND (attribute_not_exists(#lease) OR #lease < :now)',
        ExpressionAttributeNames: { '#lease': 'leaseUntil' },
        ExpressionAttributeValues: { ':lease': { N: String(now() + 60000) }, ':now': { N: String(now()) }, ':owner': { S: owner } },
      });
      row = result.Attributes;
    } catch (error) {
      if (error.code === 'ConditionalCheckFailedException') return;
      throw error;
    }
    const guard = { TableName: directoryTable, Key: job, ConditionExpression: 'leaseOwner = :owner',
      ExpressionAttributeValues: { ':owner': { S: owner } } };
    const remember = (field, attempt) => call('UpdateItem', { ...guard, UpdateExpression: 'SET #rejected = :attempt',
      ExpressionAttributeNames: { '#rejected': field },
      ExpressionAttributeValues: { ...guard.ExpressionAttributeValues, ':attempt': { S: attempt } } });
    // Walk the sorted set once per pass, even when several timer ticks are needed.
    // Failed recipients stay before the cursor until the next pass.
    const sorted = row.pending.SS.sort();
    const pending = sorted.slice(Math.max(0, sorted.indexOf(row.resumeAt?.S)));
    let remaining = sorted.length;
    let i = 0;
    try {
      for (; i < pending.length && now() < until; i += 4) {
        const recipients = pending.slice(i, i + 4);
        const event = await get(row.eventId.S);
        const sent = await Promise.allSettled(recipients.map(async recipient => {
          if (!event) return recipient;
          const account = accountId(recipient);
          if (event.granted[account] === job.directoryOrder.S) {
            await delivery.store.registerInvitee(recipient, event);
            const field = 'rejected:' + account;
            await sendOnce(delivery, { recipient, item: event, language: row.language.S }, row[field]?.S,
              attempt => remember(field, attempt));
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
      if (remaining) {
        // Back off only after trying the whole set. Unvisited recipients stay eligible.
        const complete = i >= pending.length;
        const failures = Math.min(Number(row.failures?.N ?? 0) + Number(complete), 5);
        const delay = complete ? Math.min(60, 5 * 2 ** (failures - 1)) * 60000 : 0;
        await call('UpdateItem', { ...guard,
          UpdateExpression: 'SET retryAt = :time, failures = :count' + (complete
            ? ' REMOVE leaseOwner, leaseUntil, resumeAt'
            : ', resumeAt = :next REMOVE leaseOwner, leaseUntil'),
          ExpressionAttributeValues: { ...guard.ExpressionAttributeValues, ...(!complete && { ':next': { S: pending[i] } }),
            ':time': { N: String(now() + delay) }, ':count': { N: String(failures) } } });
      }
    }
  }
  if (revision) return deliver(key(revision), deadline);
  // Oldest eligible job first. Keep the scheduling state on the existing queue row.
  const jobs = [];
  let cursor;
  do {
    const page = await call('Query', { TableName: directoryTable, ConsistentRead: true, Limit: 30,
      ProjectionExpression: 'directoryOrder, retryAt', KeyConditionExpression: 'directoryGroup = :group',
      ExpressionAttributeValues: { ':group': queue }, ...(cursor && { ExclusiveStartKey: cursor }) });
    jobs.push(...page.Items.filter(job => Number(job.retryAt?.N ?? 0) <= now()));
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length && now() + (jobs.length ? jobSliceMs : 0) < deadline);
  jobs.sort((a, b) => Number(a.retryAt?.N ?? 0) - Number(b.retryAt?.N ?? 0));
  for (const job of jobs) {
    if (now() >= deadline) break;
    await deliver(key(job.directoryOrder.S), jobs.length > 1 ? Math.min(deadline, now() + jobSliceMs) : deadline);
  }
}

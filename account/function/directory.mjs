import { batchGet } from './batch-get.mjs';

// The directory stores ordered references. Email and visits stay on the account.
export const directoryTable = 'consultation_users';
const group = { S: 'users' };
const counter = { id: { S: 'directory:user-count' } };
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' });
export const dayOf = seconds => calendar.format(seconds * 1000);
const pageSize = 50;

export function registrationOrder(owner, day, seconds) {
  return [day || '0000-00-00', String(seconds || 0).padStart(12, '0'), owner.slice('account:'.length)].join('/');
}

export function indexRegistration(TableName, owner, order) {
  return [
    { Put: { TableName: directoryTable, Item: { directoryGroup: group, directoryOrder: { S: order }, owner: { S: owner } },
      ConditionExpression: 'attribute_not_exists(directoryOrder)' } },
    { Update: { TableName, Key: counter, UpdateExpression: 'ADD #total :one',
      ExpressionAttributeNames: { '#total': 'total' }, ExpressionAttributeValues: { ':one': { N: '1' } } } },
  ];
}

// Restrict the count to one Moscow date in the registration index.
export async function countRegistrations(call, day) {
  let value = 0;
  let cursor;
  do {
    const page = await call('Query', {
      TableName: directoryTable, Select: 'COUNT', ConsistentRead: true,
      KeyConditionExpression: 'directoryGroup = :group AND begins_with(directoryOrder, :prefix)',
      ExpressionAttributeValues: { ':group': group, ':prefix': { S: day + '/' } },
      ...(cursor && { ExclusiveStartKey: cursor }),
    });
    if (!Number.isSafeInteger(page.Count) || page.Count < 0) throw new Error('Invalid registration count');
    value += page.Count;
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length);
  return { value, day };
}

export async function readDirectory(call, TableName, after) {
  // A unique suffix orders registrations in the same second. A range condition
  // works even when the row from the previous page has since disappeared.
  const before = typeof after === 'string' && /^\d{4}-\d\d-\d\d\/\d{12}\/[a-f0-9]{64}$/.test(after) ? after : '';
  const [page, count] = await Promise.all([
    call('Query', { TableName: directoryTable, ConsistentRead: true, Limit: pageSize + 1, ScanIndexForward: false,
      KeyConditionExpression: 'directoryGroup = :group' + (before ? ' AND directoryOrder < :before' : ''),
      ExpressionAttributeValues: { ':group': group, ...(before && { ':before': { S: before } }) },
    }),
    call('GetItem', { TableName, Key: counter, ConsistentRead: true }),
  ]);
  const rows = page.Items.slice(0, pageSize);
  const accounts = await batchGet(call, TableName, rows.map(row => ({ id: row.owner })));
  const byOwner = new Map(accounts.map(row => [row.id.S, row]));
  const users = rows.map(({ owner }) => {
    const row = byOwner.get(owner.S);
    if (!row) throw new Error('Account directory is incomplete');
    return {
      email: row.email?.S ?? '',
      registeredOn: row.registeredOn?.S ?? (row.registeredAt?.N ? dayOf(Number(row.registeredAt.N)) : ''),
      lastVisitedOn: row.lastVisitedOn?.S ?? '',
    };
  });
  const more = page.Items.length > pageSize || Boolean(page.LastEvaluatedKey && Object.keys(page.LastEvaluatedKey).length);
  return {
    users, total: Number(count.Item?.total.N ?? 0), continued: Boolean(before),
    after: more && rows.length ? rows.at(-1).directoryOrder.S : '',
  };
}

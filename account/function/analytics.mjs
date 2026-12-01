import { dayOf } from './directory.mjs';
import { table } from './store.mjs';

export const metrikaCounter = '106247763';
const key = { id: { S: 'admin:analytics' } };
const metrics = ['visitors', 'registrations', 'balance', 'expense'];

export function reportDays(now) {
  const yesterday = now - 86_400_000;
  return { moscow: dayOf(yesterday / 1000), utc: new Date(yesterday).toISOString().slice(0, 10) };
}

function validSample(name, sample) {
  if (typeof sample?.at !== 'string' || !Number.isFinite(Date.parse(sample.at))) return false;
  if (name !== 'balance' && (typeof sample.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(sample.day) || !Number.isFinite(Date.parse(sample.day)))) return false;
  if (name === 'visitors' || name === 'registrations') return Number.isSafeInteger(sample.value) && sample.value >= 0;
  return Number.isFinite(sample.value) && typeof sample.currency === 'string' && /^[A-Z]{3}$/.test(sample.currency);
}

export async function readAnalytics(call) {
  const { Item } = await call('GetItem', { TableName: table, Key: key });
  const result = {};
  for (const name of metrics) {
    if (!Item?.[name]?.S) continue;
    try {
      const sample = JSON.parse(Item[name].S);
      if (validSample(name, sample)) result[name] = sample;
    } catch { console.error('Invalid cached analytics metric: ' + name); }
  }
  return result;
}

export async function collectAnalytics({ call, sources, now = Date.now() }) {
  const days = reportDays(now);
  // A slow retry cannot replace a newer reading. Each source keeps its own last success.
  const results = await Promise.allSettled(metrics.map(async name => {
    const sample = await sources[name](days);
    try {
      await call('UpdateItem', {
        TableName: table, Key: key,
        UpdateExpression: 'SET #metric = :sample, #stamp = :now',
        ConditionExpression: 'attribute_not_exists(#stamp) OR #stamp < :now',
        ExpressionAttributeNames: { '#metric': name, '#stamp': name + 'At' },
        ExpressionAttributeValues: { ':sample': { S: JSON.stringify({ ...sample, at: new Date(now).toISOString() }) }, ':now': { N: String(now) } },
      });
    } catch (error) {
      if (error.code !== 'ConditionalCheckFailedException') throw error;
    }
  }));
  return metrics.filter((_, i) => results[i].status === 'rejected');
}

export async function metrikaVisitors(day, token, request = fetch) {
  if (!token) throw new Error('Missing Metrika credentials');
  const previous = new Date(Date.parse(day + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const url = new URL('https://api-metrika.yandex.net/stat/v1/data/bytime');
  url.search = new URLSearchParams({ ids: metrikaCounter, metrics: 'ym:s:users', date1: previous, date2: day, group: 'day', timezone: '+03:00', accuracy: 'full' });
  const response = await request(url, { headers: { Authorization: 'OAuth ' + token }, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Metrika HTTP ' + response.status);
  const { totals } = await response.json();
  const counts = totals?.[0];
  if (!Array.isArray(counts) || counts.length !== 2 || !counts.every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('Invalid daily visitor counts');
  const [before, value] = counts;
  return { value, change: value - before, day };
}

// Only the timer needs the token. Secret rotation and Lockbox outages stay off the sign-in path.
export async function metrikaToken(secretId, iamToken, request = fetch) {
  if (!secretId) throw new Error('Missing Metrika secret ID');
  const url = 'https://payload.lockbox.api.cloud.yandex.net/lockbox/v1/secrets/' + encodeURIComponent(secretId) + '/payload';
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + iamToken }, redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error('Lockbox HTTP ' + response.status);
  const { entries } = await response.json();
  const token = entries?.find(entry => entry.key === 'token')?.textValue;
  if (typeof token !== 'string' || !token.trim()) throw new Error('Missing Metrika token in Lockbox');
  return token.trim();
}

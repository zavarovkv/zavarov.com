import { ga4Property, ga4ReportDays } from './google-analytics.mjs';
import { dayOf } from './directory.mjs';
import { table } from './store.mjs';

const key = { id: { S: 'admin:analytics' } };
const ownerMetrics = ['visitors', 'registrations', 'balance', 'expense'];

// The public counter never reads or serializes the owner's analytics record.
const markingsKey = { id: { S: 'public:metkaid' } };

async function saveMarkings(call, markings) {
  if (!Number.isSafeInteger(markings) || markings < 0) throw new Error('Invalid markings count');
  try {
    await call('UpdateItem', {
      TableName: table, Key: markingsKey, UpdateExpression: 'SET markings = :total',
      ConditionExpression: 'attribute_not_exists(markings) OR markings < :total',
      ExpressionAttributeValues: { ':total': { N: String(markings) } },
    });
  } catch (error) {
    // Never replace a cumulative total with a stale or empty report.
    if (error.code !== 'ConditionalCheckFailedException') throw error;
  }
}

export async function readMarkings(call) {
  const { Item } = await call('GetItem', { TableName: table, Key: markingsKey });
  const value = Item?.markings?.N;
  return value ? Number(value) : undefined;
}

export function reportDays(now) {
  const yesterday = now - 86_400_000;
  return { moscow: dayOf(yesterday / 1000), utc: new Date(yesterday).toISOString().slice(0, 10) };
}

function validSample(name, sample) {
  if (typeof sample?.at !== 'string' || !Number.isFinite(Date.parse(sample.at))) return false;
  if (name !== 'balance' && (typeof sample.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(sample.day) || !Number.isFinite(Date.parse(sample.day)))) return false;
  if (name === 'visitors' && (sample.property !== ga4Property || !Number.isSafeInteger(sample.change) ||
      ga4ReportDays(sample.timeZone, Date.parse(sample.at)).yesterday !== sample.day)) return false;
  if (name === 'visitors' || name === 'registrations') return Number.isSafeInteger(sample.value) && sample.value >= 0;
  return Number.isFinite(sample.value) && typeof sample.currency === 'string' && /^[A-Z]{3}$/.test(sample.currency);
}

export async function readAnalytics(call) {
  const { Item } = await call('GetItem', { TableName: table, Key: key });
  const result = {};
  for (const name of ownerMetrics) {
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
  const metrics = Object.keys(sources);
  // A slow retry cannot replace a newer reading. Each source keeps its own last success.
  const results = await Promise.allSettled(metrics.map(async name => {
    const reading = await sources[name](days);
    if (name === 'markings') return saveMarkings(call, reading);
    const sample = { ...reading, at: new Date(now).toISOString() };
    if (!ownerMetrics.includes(name) || !validSample(name, sample)) throw new Error('Invalid analytics sample');
    try {
      await call('UpdateItem', {
        TableName: table, Key: key,
        UpdateExpression: 'SET #metric = :sample, #stamp = :now',
        ConditionExpression: 'attribute_not_exists(#stamp) OR #stamp < :now',
        ExpressionAttributeNames: { '#metric': name, '#stamp': name + 'At' },
        ExpressionAttributeValues: { ':sample': { S: JSON.stringify(sample) }, ':now': { N: String(now) } },
      });
    } catch (error) {
      if (error.code !== 'ConditionalCheckFailedException') throw error;
    }
  }));
  return metrics.filter((_, i) => results[i].status === 'rejected');
}

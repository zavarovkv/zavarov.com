import { setTimeout as delay } from 'node:timers/promises';

export async function batchGet(call, table, keys) {
  const rows = [];
  for (let i = 0; i < keys.length; i += 100) {
    let pending = keys.slice(i, i + 100);
    for (let attempt = 0; pending.length; attempt++) {
      if (attempt === 4) throw new Error('Document batch temporarily unavailable');
      if (attempt) await delay(100 * 2 ** attempt);
      const result = await call('BatchGetItem', {
        RequestItems: { [table]: { Keys: pending, ConsistentRead: true } },
      });
      rows.push(...(result.Responses[table] ?? []));
      pending = result.UnprocessedKeys?.[table]?.Keys ?? [];
    }
  }
  return rows;
}

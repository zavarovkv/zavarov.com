import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import schema from './directory.json' with { type: 'json' };
import { eventStore } from '../function/events.mjs';
import { documentAPI, table } from '../function/store.mjs';
import { dayOf, directoryTable, indexRegistration, registrationOrder } from '../function/directory.mjs';

export async function migrateDirectory(call) {
  const describe = () => call('DescribeTable', { TableName: directoryTable });
  let status;
  try {
    status = (await describe()).Table.TableStatus;
  } catch (error) {
    if (error.code !== 'ResourceNotFoundException') throw error;
    try { await call('CreateTable', schema); }
    catch (creation) { if (creation.code !== 'ResourceInUseException') throw creation; }
  }
  while (status !== 'ACTIVE') {
    await delay(1000);
    status = (await describe()).Table.TableStatus;
  }

  let cursor;
  let indexed = 0;
  do {
    const page = await call('Scan', { TableName: table, ConsistentRead: true, Limit: 100,
      FilterExpression: 'begins_with(id, :prefix) AND attribute_not_exists(directoryOrder)',
      ExpressionAttributeValues: { ':prefix': { S: 'account:' } },
      ProjectionExpression: 'id, registeredOn, registeredAt',
      ...(cursor && { ExclusiveStartKey: cursor }),
    });
    for (const row of page.Items) {
      const seconds = Number(row.registeredAt?.N ?? 0);
      const day = row.registeredOn?.S ?? (seconds ? dayOf(seconds) : '');
      const order = registrationOrder(row.id.S, day, seconds);
      try {
        await call('TransactWriteItems', { TransactItems: [
          { Update: { TableName: table, Key: { id: row.id },
            ConditionExpression: 'attribute_exists(id) AND attribute_not_exists(directoryOrder)',
            UpdateExpression: 'SET directoryOrder = :sort',
            ExpressionAttributeValues: { ':sort': { S: order } },
          } }, ...indexRegistration(table, row.id.S, order),
        ] });
        indexed++;
      } catch (error) {
        if (error.code !== 'TransactionCanceledException') throw error;
        const latest = await call('GetItem', { TableName: table, Key: { id: row.id }, ConsistentRead: true });
        if (latest.Item && !latest.Item.directoryOrder) throw error;
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor && Object.keys(cursor).length);
  return indexed;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DOCUMENT_API_ENDPOINT) throw new Error('Set DOCUMENT_API_ENDPOINT');
  const iam = execFileSync('yc', ['iam', 'create-token'], { encoding: 'utf8' }).trim();
  const call = documentAPI(process.env.DOCUMENT_API_ENDPOINT, iam);
  const indexed = await migrateDirectory(call);
  await eventStore(call).backfillCatalog();
  console.log('Indexed existing accounts:', indexed);
}

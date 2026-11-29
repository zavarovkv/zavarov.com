import { setTimeout as delay } from 'node:timers/promises';
import { table } from './store.mjs';

export const materialIdPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const key = id => ({ id: { S: id } });
const catalogPrefix = 'material:';
const grantPrefix = 'grant:';
const catalogKey = id => key(catalogPrefix + id);
const libraryKey = owner => key('library:' + owner);
const attribute = id => grantPrefix + id;

export function materialStore(call) {
  function get(Key, projection) {
    return call('GetItem', { TableName: table, Key, ConsistentRead: true, ...projection });
  }

  async function list(owner, lang) {
    const { Item = {} } = await get(libraryKey(owner));
    const ids = Object.keys(Item).filter(name => name.startsWith(grantPrefix)).map(name => name.slice(grantPrefix.length));
    const materials = [];
    for (let i = 0; i < ids.length; i += 100) {
      let keys = ids.slice(i, i + 100).map(catalogKey);
      for (let attempt = 0; keys.length; attempt++) {
        if (attempt === 4) throw new Error('Material catalog temporarily unavailable');
        if (attempt) await delay(100 * 2 ** attempt);
        const result = await call('BatchGetItem', {
          RequestItems: { [table]: { Keys: keys, ConsistentRead: true } },
        });
        for (const row of result.Responses[table] ?? []) {
          materials.push({ id: row.id.S.slice(catalogPrefix.length), title: lang === 'en' ? row.titleEn?.S ?? row.title.S : row.title.S });
        }
        keys = result.UnprocessedKeys?.[table]?.Keys ?? [];
      }
    }
    return materials.sort((a, b) => a.title.localeCompare(b.title, lang));
  }

  async function objectFor(owner, id) {
    const grant = await get(libraryKey(owner), {
      ProjectionExpression: '#grant', ExpressionAttributeNames: { '#grant': attribute(id) },
    });
    if (!grant.Item?.[attribute(id)]?.BOOL) return null;
    const { Item } = await get(catalogKey(id));
    return Item?.objectKey.S ?? null;
  }

  return { list, objectFor };
}

// Called only by the operator's local CLI. A conditional put keeps an existing
// audience from inheriting a different object when an ID is accidentally reused.
export function materialAdmin(call) {
  async function publish({ id, objectKey, title, titleEn }) {
    await call('PutItem', {
      TableName: table,
      Item: { ...catalogKey(id), objectKey: { S: objectKey }, title: { S: title }, ...(titleEn && { titleEn: { S: titleEn } }) },
      ConditionExpression: 'attribute_not_exists(id) OR objectKey = :key',
      ExpressionAttributeValues: { ':key': { S: objectKey } },
    });
  }

  async function changeAccess(id, owner, grant) {
    const update = {
      TableName: table, Key: libraryKey(owner),
      ExpressionAttributeNames: { '#grant': attribute(id) },
    };
    if (grant) {
      await call('TransactWriteItems', { TransactItems: [
        { ConditionCheck: { TableName: table, Key: catalogKey(id), ConditionExpression: 'attribute_exists(id)' } },
        { Update: { ...update, UpdateExpression: 'SET #grant = :yes', ExpressionAttributeValues: { ':yes': { BOOL: true } } } },
      ] });
    } else {
      await call('UpdateItem', { ...update, UpdateExpression: 'REMOVE #grant' });
    }
  }
  return { publish, changeAccess };
}

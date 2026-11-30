import { batchGet } from './batch-get.mjs';
import { table } from './store.mjs';

export const materialIdPattern = /^[a-z0-9][a-z0-9-]{0,79}$/;
const key = id => ({ id: { S: id } });
const catalogPrefix = 'material:';
const grantPrefix = 'grant:';
export const catalogKey = id => key(catalogPrefix + id);
export const libraryKey = owner => key('library:' + owner);
export const grantAttribute = id => grantPrefix + id;

export function materialStore(call) {
  function get(Key, projection) {
    return call('GetItem', { TableName: table, Key, ConsistentRead: true, ...projection });
  }

  async function list(owner, lang) {
    const { Item = {} } = await get(libraryKey(owner));
    const ids = Object.keys(Item).filter(name => name.startsWith(grantPrefix)).map(name => name.slice(grantPrefix.length));
    const rows = await batchGet(call, table, ids.map(catalogKey));
    const materials = rows.filter(row => row.title).map(row => ({
      id: row.id.S.slice(catalogPrefix.length),
      title: lang === 'en' ? row.titleEn?.S ?? row.title.S : row.title.S,
    }));
    return materials.sort((a, b) => a.title.localeCompare(b.title, lang));
  }

  async function objectFor(owner, id) {
    const grant = await get(libraryKey(owner), {
      ProjectionExpression: '#grant', ExpressionAttributeNames: { '#grant': grantAttribute(id) },
    });
    if (!grant.Item?.[grantAttribute(id)]?.BOOL) return null;
    const { Item } = await get(catalogKey(id));
    return Item?.title ? Item.objectKey.S : null;
  }

  return { list, objectFor };
}

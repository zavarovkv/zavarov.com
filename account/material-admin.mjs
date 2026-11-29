import { catalogKey, grantAttribute, libraryKey } from './function/materials.mjs';
import { table } from './function/store.mjs';

export function materialAdmin(call) {
  async function publish({ id, objectKey, title, titleEn }) {
    // An existing audience must never inherit a different object under the same ID.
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
      ExpressionAttributeNames: { '#grant': grantAttribute(id) },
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

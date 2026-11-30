import { catalogKey, grantAttribute, libraryKey } from './function/materials.mjs';
import { table } from './function/store.mjs';

export function materialAdmin(call) {
  function reserve(id, objectKey) {
    return call('UpdateItem', {
      TableName: table, Key: catalogKey(id),
      UpdateExpression: 'SET objectKey = :key',
      ConditionExpression: 'attribute_not_exists(id) OR objectKey = :key',
      ExpressionAttributeValues: { ':key': { S: objectKey } },
    });
  }

  function setTitle(id, title, titleEn, condition, values = {}) {
    return call('UpdateItem', {
      TableName: table, Key: catalogKey(id), ConditionExpression: condition,
      UpdateExpression: 'SET title = :title' + (titleEn ? ', titleEn = :en' : ' REMOVE titleEn'),
      ExpressionAttributeValues: { ...values, ':title': { S: title }, ...(titleEn && { ':en': { S: titleEn } }) },
    });
  }

  function publish({ id, objectKey, title, titleEn }) {
    return setTitle(id, title, titleEn, 'objectKey = :key', { ':key': { S: objectKey } });
  }

  function rename(id, title, titleEn) {
    return setTitle(id, title, titleEn, 'attribute_exists(title)');
  }

  async function changeAccess(id, owner, grant) {
    const update = {
      TableName: table, Key: libraryKey(owner),
      ExpressionAttributeNames: { '#grant': grantAttribute(id) },
    };
    if (grant) {
      await call('TransactWriteItems', { TransactItems: [
        { ConditionCheck: { TableName: table, Key: catalogKey(id), ConditionExpression: 'attribute_exists(title)' } },
        { Update: { ...update, UpdateExpression: 'SET #grant = :yes', ExpressionAttributeValues: { ':yes': { BOOL: true } } } },
      ] });
    } else {
      await call('UpdateItem', { ...update, UpdateExpression: 'REMOVE #grant' });
    }
  }
  return { reserve, publish, rename, changeAccess };
}

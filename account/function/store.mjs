import { randomBytes } from 'node:crypto';
import { accountId, hash } from './identity.mjs';

export const sessionLifetime = 30 * 24 * 60 * 60;
const linkLifetime = 15 * 60;
const calendar = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Moscow', dateStyle: 'short' });
const dayOf = seconds => calendar.format(seconds * 1000);
const newToken = () => randomBytes(32).toString('base64url');
const string = value => ({ S: value });
const number = value => ({ N: String(value) });
const key = id => ({ id: string(id) });
export const table = 'consultation_account';

// One document table with a string partition key "id" and TTL on "expires".
export function documentAPI(endpoint, iamToken) {
  return async (action, payload) => {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(5000),
      headers: {
        Authorization: 'Bearer ' + iamToken,
        'Content-Type': 'application/x-amz-json-1.0',
        'X-Amz-Target': 'DynamoDB_20120810.' + action,
      },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error('YDB request failed: ' + action);
      error.code = (result.__type ?? '').split('#').at(-1);
      throw error;
    }
    return result;
  };
}

export function accountStore(call, now = () => Math.floor(Date.now() / 1000)) {
  async function get(id) {
    const { Item } = await call('GetItem', { TableName: table, Key: key(id), ConsistentRead: true });
    return Item;
  }
  function remove(id, ReturnValues = 'NONE') {
    return call('DeleteItem', { TableName: table, Key: key(id), ReturnValues });
  }
  function put(id, fields) {
    return { Put: { TableName: table, Item: { ...key(id), ...fields } } };
  }
  function transact(TransactItems) { return call('TransactWriteItems', { TransactItems }); }
  const generation = async email => Number((await get(accountId(email)))?.generation.N ?? 0);
  function generationCondition(email, version, values = {}) {
    return {
      TableName: table, Key: key(accountId(email)),
      ConditionExpression: version === 0 ? 'attribute_not_exists(#version) OR #version = :old' : '#version = :old',
      ExpressionAttributeNames: { '#version': 'generation' },
      ExpressionAttributeValues: { ':old': number(version), ...values },
    };
  }

  async function validLink(token) {
    const item = await get('link:' + hash(token));
    if (!item || Number(item.expires.N) <= now()) return null;
    const email = item.email.S;
    if (Number(item.generation.N) !== await generation(email)) return null;
    return { email, lang: item.lang.S, generation: Number(item.generation.N) };
  }

  return {
    async issue(email, lang, ip) {
      const time = now();
      const token = newToken();
      const budgets = [
        ['total', 100, 3600], ['ip:' + hash(ip), 15, 900], ['email:' + hash(email.toLowerCase()), 5, 900],
      ].map(([name, max, window]) => {
        const end = time - time % window + window;
        return { id: 'rate:' + name + ':' + end, max, end };
      });
      const updates = budgets.map(({ id, max, end }) => ({ Update: {
        TableName: table, Key: key(id),
        ConditionExpression: 'attribute_not_exists(#uses) OR #uses < :max',
        UpdateExpression: 'SET #expires = :end ADD #uses :one',
        ExpressionAttributeNames: { '#uses': 'uses', '#expires': 'expires' },
        ExpressionAttributeValues: { ':max': number(max), ':end': number(end), ':one': number(1) },
      } }));
      let version = await generation(email);
      for (let attempt = 0; ; attempt++) {
        try {
          await transact([
            { ConditionCheck: generationCondition(email, version) },
            ...updates,
            put('link:' + hash(token), {
              email: string(email), lang: string(lang), generation: number(version), expires: number(time + linkLifetime),
            }),
          ]);
          return token;
        } catch (error) {
          if (error.code !== 'TransactionCanceledException') throw error;
          const counts = await Promise.all(budgets.map(bucket => get(bucket.id)));
          if (counts.some((item, i) => Number(item?.uses.N ?? 0) >= budgets[i].max)) return null;
          // A previous email was redeemed while issuing this one. Retry once
          // against the new generation; the cancelled write used no mail budget.
          if (attempt > 0) throw error;
          const current = await generation(email);
          if (current === version) throw error;
          version = current;
        }
      }
    },
    link: validLink,
    cancel(token) { return remove('link:' + hash(token)); },
    async redeem(token) {
      const link = await validLink(token);
      if (!link) return null;
      const session = newToken();
      const time = now();
      const firstLogin = link.generation === 0;
      const values = { ':next': number(link.generation + 1), ':email': string(link.email) };
      let update = 'SET #version = :next, email = :email';
      if (firstLogin) {
        values[':time'] = number(time);
        values[':day'] = string(dayOf(time));
        update += ', registeredAt = :time, registeredOn = :day, lastVisitedOn = :day';
      }
      try {
        await transact([
          { Delete: { TableName: table, Key: key('link:' + hash(token)),
            ConditionExpression: '#expires > :now', ExpressionAttributeNames: { '#expires': 'expires' },
            ExpressionAttributeValues: { ':now': number(time) },
          } },
          { Update: {
            ...generationCondition(link.email, link.generation, values),
            UpdateExpression: update,
          } },
          put('session:' + hash(session), {
            owner: string(accountId(link.email)), lang: string(link.lang), expires: number(time + sessionLifetime),
          }),
        ]);
      } catch (error) {
        if (error.code === 'TransactionCanceledException' && !(await validLink(token))) return null;
        throw error;
      }
      return session;
    },
    async session(token) {
      const item = await get('session:' + hash(token));
      return item && Number(item.expires.N) > now() ? { owner: item.owner.S, lang: item.lang.S } : null;
    },
    async recordVisit(owner) {
      try {
        await call('UpdateItem', {
          TableName: table, Key: key(owner),
          UpdateExpression: 'SET lastVisitedOn = :day',
          ConditionExpression: 'attribute_exists(#version) AND (attribute_not_exists(lastVisitedOn) OR lastVisitedOn < :day)',
          ExpressionAttributeNames: { '#version': 'generation' },
          ExpressionAttributeValues: { ':day': string(dayOf(now())) },
        });
      } catch (error) {
        // Another request may have already recorded this day.
        if (error.code !== 'ConditionalCheckFailedException') throw error;
      }
    },
    async listUsers() {
      const users = [];
      let cursor;
      do {
        const page = await call('Scan', {
          TableName: table, ConsistentRead: true,
          FilterExpression: 'begins_with(#id, :prefix)',
          ExpressionAttributeNames: { '#id': 'id' }, ExpressionAttributeValues: { ':prefix': string('account:') },
          ProjectionExpression: 'email, registeredOn, registeredAt, lastVisitedOn',
          ...(cursor && { ExclusiveStartKey: cursor }),
        });
        for (const row of page.Items) {
          users.push({ email: row.email?.S ?? '', registeredOn: row.registeredOn?.S ?? '',
            registeredAt: Number(row.registeredAt?.N ?? 0), lastVisitedOn: row.lastVisitedOn?.S ?? '' });
        }
        cursor = page.LastEvaluatedKey;
      } while (cursor && Object.keys(cursor).length);
      return users.sort((a, b) => b.registeredOn.localeCompare(a.registeredOn) ||
        b.registeredAt - a.registeredAt || a.email.localeCompare(b.email));
    },
    async logout(token) {
      const { Attributes } = await remove('session:' + hash(token), 'ALL_OLD');
      return Attributes?.lang?.S;
    },
  };
}

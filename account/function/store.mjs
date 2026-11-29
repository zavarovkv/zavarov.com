import { createHash, randomBytes } from 'node:crypto';

export const sessionLifetime = 30 * 24 * 60 * 60;
const linkLifetime = 15 * 60;
const hash = value => createHash('sha256').update(value).digest('hex');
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
  function remove(id) {
    return call('DeleteItem', { TableName: table, Key: key(id) });
  }
  function put(id, fields) {
    return { Put: { TableName: table, Item: { ...key(id), ...fields } } };
  }
  function transact(TransactItems) { return call('TransactWriteItems', { TransactItems }); }
  const accountId = email => 'account:' + hash(email);
  const generation = async email => Number((await get(accountId(email)))?.generation.N ?? 0);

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
      const version = await generation(email);
      try {
        await transact([...updates, put('link:' + hash(token), {
          email: string(email), lang: string(lang), generation: number(version), expires: number(time + linkLifetime),
        })]);
      } catch (error) {
        if (error.code !== 'TransactionCanceledException') throw error;
        const counts = await Promise.all(budgets.map(bucket => get(bucket.id)));
        if (counts.some((item, i) => Number(item?.uses.N ?? 0) >= budgets[i].max)) return null;
        throw error;
      }
      return token;
    },
    link: validLink,
    cancel(token) { return remove('link:' + hash(token)); },
    async redeem(token) {
      const link = await validLink(token);
      if (!link) return null;
      const session = newToken();
      const time = now();
      try {
        await transact([
          { Delete: { TableName: table, Key: key('link:' + hash(token)),
            ConditionExpression: '#expires > :now', ExpressionAttributeNames: { '#expires': 'expires' },
            ExpressionAttributeValues: { ':now': number(time) },
          } },
          { Update: { TableName: table, Key: key(accountId(link.email)),
            ConditionExpression: 'attribute_not_exists(#version) OR #version = :old',
            UpdateExpression: 'SET #version = :next',
            ExpressionAttributeNames: { '#version': 'generation' },
            ExpressionAttributeValues: { ':old': number(link.generation), ':next': number(link.generation + 1) },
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
    logout(token) { return remove('session:' + hash(token)); },
  };
}

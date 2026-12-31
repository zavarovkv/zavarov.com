import { randomBytes } from 'node:crypto';
import { accountId, hash } from './identity.mjs';
import { dayOf, indexRegistration, readDirectory, registrationOrder } from './directory.mjs';

export const sessionLifetime = 30 * 24 * 60 * 60;
const linkLifetime = 15 * 60;
const newToken = () => randomBytes(32).toString('base64url');
const string = value => ({ S: value });
const number = value => ({ N: String(value) });
const key = id => ({ id: string(id) });
const noticeId = (id, email) => 'event-notice:' + id + ':' + accountId(email);
export const table = 'consultation_account';
const eventRevisionCheck = item => ({ ConditionCheck: {
  TableName: table, Key: key('event:' + item.id), ConditionExpression: '#rev = :rev',
  ExpressionAttributeNames: { '#rev': 'revision' }, ExpressionAttributeValues: { ':rev': string(item.revision) },
} });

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
  const generation = async email => Number((await get(accountId(email)))?.generation?.N ?? 0);
  function generationCondition(email, version, values = {}) {
    return {
      TableName: table, Key: key(accountId(email)),
      ConditionExpression: version === 0 ? 'attribute_not_exists(#version) OR #version = :old' : '#version = :old',
      ExpressionAttributeNames: { '#version': 'generation' },
      ExpressionAttributeValues: { ':old': number(version), ...values },
    };
  }

  function linkWrite(token, email, lang, version, time, fields = {}) {
    return put('link:' + hash(token), {
      email: string(email), lang: string(lang), generation: number(version), expires: number(time + linkLifetime), ...fields,
    });
  }
  async function issueLink(email, lang, writes, isBlocked, fields, token = newToken()) {
    let version = await generation(email);
    for (let attempt = 0; ; attempt++) {
      try {
        await transact([
          { ConditionCheck: generationCondition(email, version) },
          ...writes,
          linkWrite(token, email, lang, version, now(), fields),
        ]);
        return token;
      } catch (error) {
        if (error.code !== 'TransactionCanceledException') throw error;
        if (await isBlocked()) return null;
        const current = await generation(email);
        if (attempt || current === version) throw error;
        version = current;
      }
    }
  }
  async function validLink(token, event) {
    const item = await get('link:' + hash(token));
    if (!item || Number(item.expires.N) <= now() || item.eventId?.S !== event?.id) return null;
    const email = item.email.S;
    if (event && (!event.recipients.includes(email) || !item.grant?.S || event.granted[accountId(email)] !== item.grant.S)) return null;
    if (Number(item.generation.N) !== await generation(email)) return null;
    return { email, lang: item.lang.S, generation: Number(item.generation.N) };
  }

  return {
    async issue(email, lang, ip) {
      const time = now();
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
      return issueLink(email, lang, updates, async () => {
        const counts = await Promise.all(budgets.map(bucket => get(bucket.id)));
        return counts.some((item, i) => Number(item?.uses.N ?? 0) >= budgets[i].max);
      });
    },
    // The durable send claim and its individual sign-in credential must exist together.
    async claimInvitation({ item, recipient, language }) {
      const marker = noticeId(item.id, recipient);
      const token = newToken();
      return issueLink(recipient, language, [
        eventRevisionCheck(item),
        { Put: { TableName: table, Item: { ...key(marker), attempt: string(hash(token)) }, ConditionExpression: 'attribute_not_exists(id)' } },
      ], () => get(marker), {
        eventId: string(item.id), grant: string(item.granted[accountId(recipient)]),
      }, token);
    },
    async releaseInvitation({ item, recipient }, attempt) {
      const marker = noticeId(item.id, recipient);
      try {
        await transact([
          { Delete: { TableName: table, Key: key(marker), ConditionExpression: 'attempt = :attempt',
            ExpressionAttributeValues: { ':attempt': string(attempt) } } },
          { Delete: { TableName: table, Key: key('link:' + attempt) } },
        ]);
      } catch (error) {
        // A replay of an old rejection must never clear a newer send claim.
        if (error.code !== 'TransactionCanceledException' || (await get(marker))?.attempt?.S === attempt) throw error;
      }
    },
    link: validLink,
    cancel(token) { return remove('link:' + hash(token)); },
    async registerInvitee(email, event) {
      const owner = accountId(email);
      const time = now();
      const day = dayOf(time);
      const order = registrationOrder(owner, day, time);
      if ((await get(owner))?.directoryOrder) return;
      try {
        await transact([eventRevisionCheck(event), { Update: { TableName: table, Key: key(owner),
          ConditionExpression: 'attribute_not_exists(directoryOrder)',
          UpdateExpression: 'SET email = :email, registeredAt = :time, registeredOn = :day, directoryOrder = :sort',
          ExpressionAttributeValues: { ':email': string(email), ':time': number(time), ':day': string(day), ':sort': string(order) },
        } }, ...indexRegistration(table, owner, order)]);
      } catch (error) {
        if (error.code !== 'TransactionCanceledException' || !(await get(owner))?.directoryOrder) throw error;
      }
    },
    async redeem(token, event, retryRace = true) {
      const link = await validLink(token, event);
      if (!link) return null;
      const session = newToken();
      const time = now();
      const owner = accountId(link.email);
      const firstLogin = link.generation === 0 && !(await get(owner))?.directoryOrder;
      const values = { ':next': number(link.generation + 1), ':email': string(link.email) };
      let update = 'SET #version = :next, email = :email';
      if (firstLogin) {
        values[':time'] = number(time);
        values[':day'] = string(dayOf(time));
        values[':sort'] = string(registrationOrder(owner, values[':day'].S, time));
        update += ', directoryOrder = :sort';
        update += ', registeredAt = :time, registeredOn = :day, lastVisitedOn = :day';
      }
      const condition = generationCondition(link.email, link.generation, values);
      if (firstLogin) condition.ConditionExpression = '(' + condition.ConditionExpression + ') AND attribute_not_exists(directoryOrder)';
      try {
        await transact([
          ...(event ? [eventRevisionCheck(event)] : []),
          { Delete: { TableName: table, Key: key('link:' + hash(token)),
            ConditionExpression: '#expires > :now', ExpressionAttributeNames: { '#expires': 'expires' },
            ExpressionAttributeValues: { ':now': number(time) },
          } },
          { Update: {
            ...condition,
            UpdateExpression: update,
          } },
          ...(firstLogin ? indexRegistration(table, owner, values[':sort'].S) : []),
          put('session:' + hash(session), {
            owner: string(owner), lang: string(link.lang), expires: number(time + sessionLifetime),
          }),
        ]);
      } catch (error) {
        if (error.code === 'TransactionCanceledException') {
          if (!(await validLink(token, event))) return null;
          if (event) {
            const current = await get('event:' + event.id);
            if (current?.revision?.S !== event.revision) {
              return current?.document && retryRace ? this.redeem(token, JSON.parse(current.document.S), false) : null;
            }
          }
          if (firstLogin && retryRace && (await get(owner))?.directoryOrder) return this.redeem(token, event, false);
        }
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
    listUsers(after) { return readDirectory(call, table, after); },
    async logout(token) {
      const { Attributes } = await remove('session:' + hash(token), 'ALL_OLD');
      return Attributes?.lang?.S;
    },
  };
}

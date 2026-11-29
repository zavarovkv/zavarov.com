import { createHash } from 'node:crypto';

const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export function normalizeEmail(value) {
  const email = typeof value === 'string' ? value.trim() : '';
  const [local, domain] = email.split('@');
  if (email.length > 254 || local.length > 64 || !emailPattern.test(email)) return null;
  return local + '@' + domain.toLowerCase();
}

export const hash = value => createHash('sha256').update(value).digest('hex');
export const accountId = normalizedEmail => 'account:' + hash(normalizedEmail);

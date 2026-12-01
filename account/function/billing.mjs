import grpc from '@grpc/grpc-js';
import { loadSync } from '@grpc/proto-loader';
import { fileURLToPath } from 'node:url';

const definition = loadSync(fileURLToPath(new URL('billing.proto', import.meta.url)), { enums: String });
const { ConsumptionCoreService } = grpc.loadPackageDefinition(definition).yandex.cloud.billing.usage_records.v1;
const client = new ConsumptionCoreService('billing.api.cloud.yandex.net:443', grpc.credentials.createSsl());

function money(amount, currency) {
  if (typeof amount !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(Number(amount)) ||
      !['RUB', 'USD', 'KZT', 'EUR'].includes(currency)) throw new Error('Invalid billing response');
  return { value: Number(amount), currency };
}

export async function cloudBalance(account, token) {
  const url = 'https://billing.api.cloud.yandex.net/billing/v1/billingAccounts/' + encodeURIComponent(account);
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) throw new Error('Billing HTTP ' + response.status);
  const { balance, currency } = await response.json();
  return money(balance, currency);
}

export async function cloudExpense(account, cloud, token, day) {
  if (!cloud) throw new Error('Missing cloud ID');
  // Billing selects inclusive UTC dates and ignores the time within each day.
  const date = { seconds: Date.parse(day + 'T00:00:00Z') / 1000 };
  const query = { billingAccountId: account, cloudIds: [cloud], startDate: date, endDate: date, aggregationPeriod: 'DAY' };
  const headers = new grpc.Metadata();
  headers.set('authorization', 'Bearer ' + token);
  const report = await new Promise((resolve, reject) => {
    client.getBillingAccountUsageReport(query, headers, { deadline: Date.now() + 6000 },
      (error, value) => error ? reject(error) : resolve(value));
  });
  return { ...money(report.expense?.value, report.currency), day };
}

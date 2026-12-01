export const ga4Property = '422747198';
export const ga4Overview = 'https://analytics.google.com/analytics/web/#/a298430341p' + ga4Property + '/reports/intelligenthome';

export function ga4ReportDays(timeZone, now = Date.now()) {
  if (!timeZone) throw new Error('Missing GA4 reporting timezone');
  const localDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone }).format(now);
  const midnight = Date.parse(localDate + 'T00:00:00Z');
  const dateAgo = days => new Date(midnight - days * 86_400_000).toISOString().slice(0, 10);
  return { yesterday: dateAgo(1), previous: dateAgo(2) };
}

// The hourly collector alone opens the credential and requests read-only access.
export async function googleAccessToken(secretId, iamToken, request = fetch) {
  if (!secretId) throw new Error('Missing GA4 secret ID');
  const url = 'https://payload.lockbox.api.cloud.yandex.net/lockbox/v1/secrets/' + encodeURIComponent(secretId) + '/payload';
  const response = await request(url, {
    headers: { Authorization: 'Bearer ' + iamToken }, redirect: 'error', signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error('Lockbox HTTP ' + response.status);
  const { entries } = await response.json();
  const value = entries?.find(entry => entry.key === 'service_account')?.textValue;
  if (!value) throw new Error('Missing GA4 service account');
  const credentials = JSON.parse(value);
  if (credentials?.type !== 'service_account' || !credentials.client_email || !credentials.private_key) throw new Error('Invalid GA4 service account');
  const { JWT } = await import('google-auth-library');
  const client = new JWT({
    email: credentials.client_email, key: credentials.private_key,
    scopes: ['https://www.googleapis.com/auth/analytics.readonly'],
    transporterOptions: { timeout: 6000, signal: AbortSignal.timeout(6000) },
  });
  const { access_token } = await client.authorize();
  if (!access_token) throw new Error('Google did not issue an access token');
  return access_token;
}

export async function googleVisitors(token, { request = fetch, now = Date.now() } = {}) {
  const response = await request('https://analyticsdata.googleapis.com/v1beta/properties/' + ga4Property + ':runReport', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(6000),
    body: JSON.stringify({
      dateRanges: [{ startDate: '2daysAgo', endDate: 'yesterday' }],
      dimensions: [{ name: 'date' }], metrics: [{ name: 'totalUsers' }],
      dimensionFilter: { filter: { fieldName: 'hostName', inListFilter: { values: ['zavarov.com', 'www.zavarov.com'] } } },
      keepEmptyRows: true,
    }),
  });
  if (!response.ok) throw new Error('GA4 HTTP ' + response.status);
  const { metadata, dimensionHeaders, metricHeaders, rows = [], rowCount = 0 } = await response.json();
  if (dimensionHeaders?.[0]?.name !== 'date' || metricHeaders?.[0]?.name !== 'totalUsers' ||
      !Array.isArray(rows) || rows.length !== rowCount || rowCount > 2 || (metadata?.subjectToThresholding && rowCount < 2)) throw new Error('Incomplete GA4 report');
  const timeZone = metadata?.timeZone;
  const { yesterday, previous } = ga4ReportDays(timeZone, now);
  const counts = new Map();
  for (const row of rows) {
    const date = row.dimensionValues?.[0]?.value;
    const count = row.metricValues?.[0]?.value;
    if (![yesterday, previous].some(day => day.replaceAll('-', '') === date) || counts.has(date) ||
        typeof count !== 'string' || !/^\d+$/.test(count) || !Number.isSafeInteger(Number(count))) throw new Error('Invalid GA4 visitor count');
    counts.set(date, Number(count));
  }
  // GA4 omits dates without events even with keepEmptyRows.
  const value = counts.get(yesterday.replaceAll('-', '')) ?? 0;
  const before = counts.get(previous.replaceAll('-', '')) ?? 0;
  return { property: ga4Property, value, change: value - before, day: yesterday, timeZone };
}

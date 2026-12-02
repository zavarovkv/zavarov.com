// CommonJS entry point for Yandex Cloud Functions (nodejs22).
exports.handler = async function handler(event, context) {
  const [{ handleAccount }, { accountStore, documentAPI }, { sendLoginLink }, { materialStore }] = await Promise.all([
    import('./server.mjs'), import('./store.mjs'), import('./mail.mjs'), import('./materials.mjs'),
  ]);
  const { accountId, normalizeEmail } = await import('./identity.mjs');
  const { publishLink } = await import('./material-links.mjs');
  const adminEmail = normalizeEmail(process.env.ACCOUNT_ADMIN_EMAIL);
  const iamToken = context.token?.access_token;
  if (!iamToken || !process.env.DOCUMENT_API_ENDPOINT) {
    return { statusCode: 503, headers: { 'Cache-Control': 'no-store' }, body: '' };
  }
  const call = documentAPI(process.env.DOCUMENT_API_ENDPOINT, iamToken);
  if (!event.requestContext && event.messages?.[0]?.event_metadata?.event_type === 'yandex.cloud.events.serverless.triggers.TimerMessage') {
    const { collectAnalytics } = await import('./analytics.mjs');
    const { googleAccessToken, googleVisitors } = await import('./google-analytics.mjs');
    const { countRegistrations } = await import('./directory.mjs');
    const { cloudBalance, cloudExpense } = await import('./billing.mjs');
    const account = process.env.BILLING_ACCOUNT_ID;
    const failed = await collectAnalytics({ call, sources: {
      visitors: async () => googleVisitors(await googleAccessToken(process.env.GA4_SECRET_ID, iamToken)),
      registrations: dates => countRegistrations(call, dates.moscow),
      balance: () => cloudBalance(account, iamToken),
      expense: dates => cloudExpense(account, process.env.BILLING_CLOUD_ID, iamToken, dates.utc),
    } });
    if (failed.length) console.error('Analytics refresh failed: ' + failed.join(', '));
    return { failed };
  }
  return handleAccount(event, {
    store: accountStore(call),
    adminOwner: adminEmail ? accountId(adminEmail) : null,
    materials: materialStore(call),
    publishLink: (link, owner) => publishLink(call, link, owner),
    analytics: async () => (await import('./analytics.mjs')).readAnalytics(call),
    layout: async lang => (await import('./layout.mjs')).getSiteLayout(lang),
    sign: async objectKey => {
      const { signMaterial } = await import('./storage.mjs');
      return signMaterial(process.env.MATERIALS_BUCKET, objectKey, iamToken);
    },
    deliver: options => sendLoginLink({ ...options, iamToken }),
  });
};

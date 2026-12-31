// CommonJS entry point for Yandex Cloud Functions (nodejs22).
exports.handler = async function handler(event, context) {
  const [{ handleAccount }, { accountStore, documentAPI }, { sendLoginLink }, { materialStore }] = await Promise.all([
    import('./server.mjs'), import('./store.mjs'), import('./mail.mjs'), import('./materials.mjs'),
  ]);
  const { accountId, normalizeEmail } = await import('./identity.mjs');
  const { eventStore } = await import('./events.mjs');
  const { deliverEventNotices } = await import('./event-notices.mjs');
  const { sendEventNotice } = await import('./mail.mjs');
  const { publishLink } = await import('./material-links.mjs');
  const adminEmail = normalizeEmail(process.env.ACCOUNT_ADMIN_EMAIL);
  const iamToken = context.token?.access_token;
  if (!iamToken || !process.env.DOCUMENT_API_ENDPOINT) {
    return { statusCode: 503, headers: { 'Cache-Control': 'no-store' }, body: '' };
  }
  const call = documentAPI(process.env.DOCUMENT_API_ENDPOINT, iamToken);
  const events = eventStore(call);
  const store = accountStore(call);
  const notify = (revision, deadline) => deliverEventNotices(call, events.getForNotices, {
    store,
    send: message => sendEventNotice({ ...message, iamToken }),
  }, revision, deadline);
  if (!event.requestContext && event.messages?.[0]?.event_metadata?.event_type === 'yandex.cloud.events.serverless.triggers.TimerMessage') {
    if (event.messages[0].details?.payload === 'event-notices') {
      await notify(undefined, Date.now() + 15000);
      return {};
    }
    const { collectAnalytics } = await import('./analytics.mjs');
    const { googleAccessToken, googleVisitors, googleMarkings } = await import('./google-analytics.mjs');
    const { countRegistrations } = await import('./directory.mjs');
    const { cloudBalance, cloudExpense } = await import('./billing.mjs');
    const account = process.env.BILLING_ACCOUNT_ID;
    const token = googleAccessToken(process.env.GA4_SECRET_ID, iamToken);
    const now = Date.now();
    const failed = await collectAnalytics({ call, now, sources: {
      visitors: async () => googleVisitors(await token, { now }),
      markings: async () => googleMarkings(await token),
      registrations: dates => countRegistrations(call, dates.moscow),
      balance: () => cloudBalance(account, iamToken),
      expense: dates => cloudExpense(account, process.env.BILLING_CLOUD_ID, iamToken, dates.utc),
    } });
    if (failed.length) console.error('Analytics refresh failed: ' + failed.join(', '));
    return { failed };
  }
  return handleAccount(event, {
    store, events, notify, bucket: process.env.MATERIALS_BUCKET,
    adminOwner: adminEmail ? accountId(adminEmail) : null,
    materials: materialStore(call),
    listObjects: async () => (await import('./storage-inventory.mjs')).listMaterialObjects(process.env.MATERIALS_BUCKET, iamToken),
    publishLink: (link, owner) => publishLink(call, link, owner),
    analytics: async () => (await import('./analytics.mjs')).readAnalytics(call),
    markings: async () => (await import('./analytics.mjs')).readMarkings(call),
    layout: async lang => (await import('./layout.mjs')).getSiteLayout(lang),
    verifyUpload: async (key, size, video) => (await import('./storage.mjs')).verifyUpload(process.env.MATERIALS_BUCKET, key, size, video, iamToken),
    sign: async (objectKey, method) => {
      const { signMaterial } = await import('./storage.mjs');
      return signMaterial(process.env.MATERIALS_BUCKET, objectKey, iamToken, method);
    },
    deliver: options => sendLoginLink({ ...options, iamToken }),
  });
};

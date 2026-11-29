// CommonJS entry point for Yandex Cloud Functions (nodejs22).
exports.handler = async function handler(event, context) {
  const [{ handleAccount }, { accountStore, documentAPI }, { sendLoginLink }, { materialStore }] = await Promise.all([
    import('./server.mjs'), import('./store.mjs'), import('./mail.mjs'), import('./materials.mjs'),
  ]);
  const { accountId, normalizeEmail } = await import('./identity.mjs');
  const adminEmail = normalizeEmail(process.env.ACCOUNT_ADMIN_EMAIL);
  const iamToken = context.token?.access_token;
  if (!iamToken || !process.env.DOCUMENT_API_ENDPOINT) {
    return { statusCode: 503, headers: { 'Cache-Control': 'no-store' }, body: '' };
  }
  const call = documentAPI(process.env.DOCUMENT_API_ENDPOINT, iamToken);
  return handleAccount(event, {
    store: accountStore(call),
    adminOwner: adminEmail ? accountId(adminEmail) : null,
    materials: materialStore(call),
    layout: async lang => (await import('./layout.mjs')).getSiteLayout(lang),
    sign: async objectKey => {
      const { signMaterial } = await import('./storage.mjs');
      return signMaterial(process.env.MATERIALS_BUCKET, objectKey, iamToken);
    },
    deliver: options => sendLoginLink({ ...options, iamToken }),
  });
};

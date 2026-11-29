// CommonJS entry point for Yandex Cloud Functions (nodejs22).
exports.handler = async function handler(event, context) {
  const [{ handleAccount }, { accountStore, documentAPI }, { sendLoginLink }] = await Promise.all([
    import('./server.mjs'), import('./store.mjs'), import('./mail.mjs'),
  ]);
  const iamToken = context.token?.access_token;
  if (!iamToken || !process.env.DOCUMENT_API_ENDPOINT) {
    return { statusCode: 503, headers: { 'Cache-Control': 'no-store' }, body: '' };
  }
  return handleAccount(event, {
    store: accountStore(documentAPI(process.env.DOCUMENT_API_ENDPOINT, iamToken)),
    deliver: options => sendLoginLink({ ...options, iamToken }),
  });
};

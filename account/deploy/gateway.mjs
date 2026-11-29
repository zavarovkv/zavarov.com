// Emit expanded OpenAPI JSON. API Gateway does not resolve YAML aliases in operations.
const [functionId, gatewayIdentity, bucket] = process.argv.slice(2);
if (!functionId || !gatewayIdentity || !/^[a-z0-9][a-z0-9-]+[a-z0-9]$/.test(bucket ?? '')) {
  throw new Error('Usage: node gateway.mjs FUNCTION_ID GATEWAY_SA_ID SITE_BUCKET');
}

function operation(integration) {
  return {
    responses: { default: { description: 'Origin response' } },
    'x-yc-apigateway-integration': integration,
  };
}

function read(integration) {
  const action = operation(integration);
  return { get: action, head: action };
}

function pathParameter(name) {
  return [{ name, in: 'path', required: true, schema: { type: 'string' } }];
}

const account = {
  'x-yc-apigateway-any-method': operation({
    type: 'cloud_functions', function_id: functionId, service_account_id: gatewayIdentity,
    payload_format_version: '2.0',
  }),
};
const site = 'https://' + bucket + '.website.yandexcloud.net/';
const paths = {
  '/profile': account,
  '/profile/': account,
  '/profile/{route+}': { parameters: pathParameter('route'), ...account },
  '/': read({ type: 'http', url: site }),
  '/data/{file+}': {
    parameters: pathParameter('file'),
    ...read({
      type: 'dummy', http_code: 302,
      http_headers: { Location: 'https://storage.yandexcloud.net/' + bucket + '/data/{file}' },
      content: { '*': '' },
    }),
  },
  '/{path+}/': { parameters: pathParameter('path'), ...read({ type: 'http', url: site + '{path}/index.html' }) },
  '/{path+}': { parameters: pathParameter('path'), ...read({ type: 'http', url: site + '{path}' }) },
};
console.log(JSON.stringify({
  openapi: '3.0.0',
  info: { title: 'zavarov.com', version: '1.0.0' },
  'x-yc-apigateway': { ignoreTrailingSlashes: false },
  paths,
}, null, 2));

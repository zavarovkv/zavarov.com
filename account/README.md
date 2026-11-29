# Consultation account

Production URL: `https://zavarov.com/profile` (RU and EN). The existing Hugo form
posts to the same origin. API Gateway sends `/profile` and its child paths to a
private Node.js 22 function. The function uses its service account's short-lived
IAM token for YDB Document API and Postbox. It has no npm dependencies.

Opening an emailed link displays the recipient and a confirmation button. Only
the confirmation POST redeems the link. YDB atomically consumes it, invalidates
other outstanding links for the address and creates a session. The cookie is
host-only, Secure and HttpOnly. Session expiry is checked on every request;
logout revokes it immediately. All account responses are private and uncached.

## Provision once in the selected Yandex Cloud folder

1. Create a **serverless YDB database** and copy its *Document API endpoint*
   into `DOCUMENT_API_ENDPOINT`. Create the document table from
   [table.json](deploy/table.json), then enable TTL on the numeric `expires`
   attribute (Unix seconds). Rows representing accounts have no TTL. Use an
   operator identity for schema creation, and allow the function identity to read
   and write the account table.
2. In **Postbox**, add `zavarov.com`, publish its DKIM records and wait for
   verification. Allow `info@zavarov.com` as the sender and grant the function
   identity `postbox.sender` in the Postbox folder. Leave link tracking off
   for sign-in messages.
3. Create a **private function**. Give the gateway's separate identity
   `functions.functionInvoker` on that function. Publish the function version
   from the repository root:

   ```sh
   yc serverless function version create \
     --function-id "$FUNCTION_ID" --runtime nodejs22 --entrypoint index.handler \
     --source-path account/function --service-account-id "$FUNCTION_SA_ID" \
     --environment "DOCUMENT_API_ENDPOINT=$DOCUMENT_API_ENDPOINT" \
     --execution-timeout 30s --memory 128m
   ```

4. Create a **dedicated public site bucket** with a DNS-compatible name without
   dots. Enable website hosting, use `index.html` as the index and `404.html` as
   the error document. Publish the checked Hugo output there. Set the GitHub
   Actions variable `YC_SITE_BUCKET` and secrets `YC_SITE_ACCESS_KEY_ID` and
   `YC_SITE_SECRET_ACCESS_KEY` for a publisher scoped to this bucket. Sync prunes
   removed site files. Keep this identity separate from the function identity.
5. Generate the gateway specification and pass it to `yc serverless api-gateway
   create` or `update` with `--spec` and `--no-logging`. Static requests forward
   no account cookies. Dataset downloads go directly to Object Storage to
   accommodate the gateway response size limit.

   ```sh
   node account/deploy/gateway.mjs "$FUNCTION_ID" "$GATEWAY_SA_ID" "$YC_SITE_BUCKET" > /tmp/blog-gateway.json
   ```

The production database uses on-demand capacity, a 1 GB storage cap and a
1 RU/s rate limit. The folder's monthly YDB budget notifies at 1 and 5 RUB.
These thresholds notify the owner without stopping the service.

To create the table and enable TTL using the operator's configured CLI identity:

```sh
node --input-type=module <<'JS'
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { documentAPI } from './account/function/store.mjs';
const iam = execFileSync('yc', ['iam', 'create-token'], { encoding: 'utf8' }).trim();
const call = documentAPI(process.env.DOCUMENT_API_ENDPOINT, iam);
const schema = JSON.parse(readFileSync('account/deploy/table.json'));
await call('CreateTable', schema);
await call('UpdateTimeToLive', {
  TableName: schema.TableName, TimeToLiveSpecification: { Enabled: true, AttributeName: 'expires' },
});
JS
```

## Domain and verification

Use Certificate Manager for `zavarov.com`. Before delegating the domain to Yandex
Cloud DNS, copy and verify the current website, mail and verification records.
Coordinate DNSSEC with the registrar if enabled. Delegate DNS with the current GitHub Pages A/AAAA records. Switch the apex to the
gateway's ANAME only after the certificate is issued and the public site and function are ready.
Keep the previous Pages deployment available for rollback.

Verify a Hugo article, Pagefind search, a large CSV download and a missing page.
Check that a guest gets HTTP 404 at both `/profile` and `/profile/`. On the
canonical origin, request one login email, confirm it, open the cabinet again,
sign out, and confirm the same link is spent. The form opens an existing session
directly. A failed mail request keeps the address available for retry.

## Consultation files

The first release contains the empty account page. Recordings and prepared
materials belong in a **separate private Object Storage bucket**. When materials
are added, store the owner's account ID and object key in YDB. Authorize each
request against the session, then issue a short-lived signed GET URL. Video and
downloads go directly from storage to the browser. Anyone holding a signed URL
can use it until expiry. The public bucket publisher needs no access to this bucket.

[Postbox identity setup](https://yandex.cloud/ru/docs/postbox/quickstart) ·
[API Gateway custom domains](https://yandex.cloud/ru/docs/api-gateway/operations/api-gw-domains) ·
[Object Storage signed URLs](https://yandex.cloud/ru/docs/storage/concepts/pre-signed-urls)

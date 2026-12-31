# Consultation account

Production URL: `https://zavarov.com/profile` (RU and EN). The existing Hugo form
posts to the same origin. API Gateway sends `/profile` and its child paths to a
private Node.js 22 function. The function uses its service account's short-lived
IAM token for YDB Document API, Postbox and Object Storage. The function package pins its gRPC client for Object Storage.

Opening an emailed link signs the user in and opens the profile. Confirmation GET and HEAD
are read-only so ordinary email link previews preserve the token. A visible
browser tab submits a same-origin POST automatically. A button is available
when JavaScript is disabled. YDB atomically consumes it, invalidates
other outstanding links for the address and creates a session. Issuing a link
checks the same account generation when storing it so a concurrent sign-in
cannot leave a newly issued link invalid at the time of writing. The cookie is
host-only, Secure and HttpOnly. Session expiry is checked on every request;
logout revokes it immediately. All account responses are private and uncached.

The private function grants the user directory to the verified account matching
`ACCOUNT_ADMIN_EMAIL`. Set this variable only on the function. Without it every
account gets the ordinary materials view. Existing sessions use the same rule.
An invitation or confirmed first sign-in records the email and registration time in the existing
account row. A successful GET of the profile or an authorized material, including
event files and links, updates the last visit by Moscow calendar day. HEAD requests
do not count. The owner view queries a registration index, newest first, with 50 users per page.
Registration and the total count commit atomically. Legacy accounts with no
recorded registration date appear last with an explicit unknown date. The next
verified sign-in restores a missing email address without changing its registration date.

## Owner analytics

The three counters above the directory link to the GA4 Reports overview,
the user directory (`#users`), and the billing account. Visitors are GA4 `totalUsers` on zavarov.com and www.zavarov.com for the
last completed day in the reporting timezone of property `422747198`. The change below Visitors compares that day's unique
visitors with the preceding day. The change below Users counts confirmed registrations
on the previous Moscow calendar day using the directory index. Positive changes are green,
negative changes red. Changes that round to zero have no caption. Daily spend appears below the current balance,
using the selected cloud's net expense for the previous UTC day. Billing may
revise the amount. The display rounds daily spending to the nearest whole currency unit
and discards the fractional part of the balance. Cached amounts retain full precision.
Registered users is the directory total across all pages.

An hourly Cloud Functions timer refreshes visitor statistics, registrations, balance and spending independently.
One private YDB item keeps the last successful value and its date for each source.
Each reading is validated before storage. Invalid readings preserve the previous value.
The admin page reads it alongside the directory. A missing reading displays
the red character 無 with a localized accessible label. Its single-glyph Noto
Serif TC subset and OFL license are served with the site. An older daily
reading is labeled “previous period”.
Ordinary profiles and session probes skip this read.

Set `BILLING_ACCOUNT_ID` and `BILLING_CLOUD_ID` on the function, and give its
service account `billing.accounts.viewer` on that billing account. Set
`GA4_SECRET_ID` to a Lockbox secret and grant the function identity
`lockbox.payloadViewer` on that secret. Enable the Google Analytics Data API in
the Google Cloud project that owns the service account and grant its email the
Viewer role on GA4 property `422747198`. Store the service account JSON as the
text entry `service_account` in Lockbox. The timer exchanges it for a short-lived
`analytics.readonly` access token. The website and its pages receive only counts.
Adding a version takes effect at the next refresh without a deployment.
Schedule a single timer with cron `17 * ? * * *` using an identity with
`functions.functionInvoker` on the private function.

The same timer reads the cumulative `pdf_mark_success` count from the Metka
property (`571601702`, stream `16624687067`). Grant the existing Google identity
Viewer access to that property. Its public total lives in a separate
`public:metkaid` item. The build reads only `{ "markings": number }` from
`GET /profile/metkaid-marks.json`. Requests never trigger a Google API call.

## Local checks

CI installs and audits the function's own lockfile and runs all account tests
against a disposable Moto server before site deployment. To run the same tests
locally, start the emulator in a separate terminal:

```sh
docker run --rm -p 127.0.0.1:5187:5000 motoserver/moto:5.1.17
```

From the repository root:

```sh
npm ci --prefix account/function
npm audit --prefix account/function --audit-level=moderate
ACCOUNT_TEST_DOCAPI=http://127.0.0.1:5187 node --test tests/account-*.test.mjs
```

The tests create the table from the deployment schema and use a test identity.

## Provision once in the selected Yandex Cloud folder

1. Create a **serverless YDB database** and copy its *Document API endpoint*
   into `DOCUMENT_API_ENDPOINT`. Create the document table from
   [table.json](deploy/table.json), then enable TTL on the numeric `expires`
   attribute (Unix seconds). Rows representing accounts have no TTL. Use an
   operator identity for schema creation, and allow the function identity to read
   and write the account and directory tables.
   When upgrading an existing table, run `node account/deploy/migrate-directory.mjs`
   with the operator identity and `DOCUMENT_API_ENDPOINT` before publishing the
   function. Run it again after switching versions to catch sign-ins during rollout.
   Both runs are safe to repeat. The migration creates the on-demand consultation_users table in the same database and
   adds only missing directory keys and counts. It never prints email addresses.
2. In **Postbox**, add `zavarov.com`, publish its DKIM records and wait for
   verification. Allow `info@zavarov.com` as the sender and grant the function
   identity `postbox.sender` in the Postbox folder. Leave link tracking off
   for sign-in messages.
3. For changes that introduce new markup and styles together, publish the Hugo build
   first. Check that both `/account-layout.html` and `/en/account-layout.html`
   reference the new stylesheets and that the assets load before activating the
   function version. A new function instance then reads the matching layout.

   Create a **private function**. Give the gateway's separate identity
   `functions.functionInvoker` on that function. Package the committed function
   files and their lockfile from the repository root:

   ```sh
   package_dir=$(mktemp -d)
   git archive --format=zip --output="$package_dir/function.zip" HEAD:account/function
   yc serverless function version create \
     --function-id "$FUNCTION_ID" --runtime nodejs22 --entrypoint index.handler \
     --source-path "$package_dir/function.zip" --service-account-id "$FUNCTION_SA_ID" \
     --environment "DOCUMENT_API_ENDPOINT=$DOCUMENT_API_ENDPOINT,MATERIALS_BUCKET=$MATERIALS_BUCKET,SITE_LAYOUT_ORIGIN=https://storage.yandexcloud.net/$YC_SITE_BUCKET/,ACCOUNT_ADMIN_EMAIL=$ACCOUNT_ADMIN_EMAIL,BILLING_ACCOUNT_ID=$BILLING_ACCOUNT_ID,BILLING_CLOUD_ID=$BILLING_CLOUD_ID,GA4_SECRET_ID=$GA4_SECRET_ID" \
     --execution-timeout 30s --memory 128m
   ```

4. Create a **dedicated public site bucket** with a DNS-compatible name without
   dots. Enable website hosting, use `index.html` as the index and `404.html` as
   the error document. Publish the checked Hugo output there. Set the GitHub
   Actions variable `YC_SITE_BUCKET` and secrets `YC_SITE_ACCESS_KEY_ID` and
   `YC_SITE_SECRET_ACCESS_KEY` for a publisher scoped to this bucket. The publisher prunes removed pages and keeps retired fingerprinted assets for seven days. Keep this identity separate from the function identity.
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
canonical origin, open a sign-in email link, revisit the cabinet,
sign out, and confirm the same link is spent. When the header account icon
is activated, a same-origin HEAD request checks the session. A 404
opens the sign-in form. An active session opens the profile in the current
page language. If the check times out or the service is unavailable, the browser
opens the profile URL and the server checks access there. A temporary data
service failure returns HTTP 503 with a localized retry link. A failed confirmation
offers a fresh sign-in link. A definite Postbox rejection cancels the token. If
delivery is uncertain, the form asks the reader to check their inbox and the
link keeps its original expiry. Closing the menu
or leaving the page cancels a pending action. If the email request receives
no response, the form keeps the address and allows a manual retry.

## Blog layout

Hugo emits one public design template per language (`account-layout.html`).
Each template declares `noindex,nofollow` and loads the external preferences
script once. The templates omit analytics, including the noscript counter.
The function loads the template from the public site bucket. Signed-in profiles
use the blog avatar linking home, a localized profile link and a sign-out
button that posts to `/profile/logout`. Guest and expired-link pages use the
blog header. Both share the blog styles, footer and local scripts. Each
instance revalidates its layout after one minute. Concurrent requests in the
same language share a refresh. If a refresh fails or returns an incomplete
template, the instance serves the last valid layout and retries after ten
seconds. Material lists and session
data are rendered per request and stay outside the public build. Guests and
unavailable materials receive the blog's standard Hugo 404 at the requested
URL. All account pages omit analytics. The footer switches the language of
the current page with `?lang=en` or `?lang=ru`.

## Consultation files

A recording or handout has one catalog entry and one object in the private
`zavarov-com-profile-materials` bucket. Its audience can be one client or an
entire webinar. The profile lists only items granted to the signed-in address.
Granting access works before someone's first sign-in and sends no email.

From **Events → Add an event**, choose Seminar or Consultation, enter one title shared by both languages and add participants
by email. An optional plain-text message appears below the event title in each participant’s
account, with its paragraphs and line breaks. The bold Materials label appears when the event
has a recording, file or link. The table opens the same editor to change the audience
or attachments. The form accepts one
video, multiple files and multiple named HTTPS links. Files go from the browser directly
to the private materials bucket under an event-specific key. Single uploads are limited
to 5 GB each. Before uploading, the editor checks the 64 KiB limit on the encoded
form including all attachment metadata. Removing an attachment unlists it. The private object remains in storage.
The Events table shows the original creation date in Moscow time, newest first. In the editor,
choose **Delete** and confirm to remove the event from all accounts and revoke access through the
cabinet, including outstanding invitations. Private objects remain in storage.
The owner's **Materials** table below Events lists event attachments, HTTPS links, individual
materials granted to the owner, and uploads remaining in storage. Each row counts distinct
current events. The same URL can occur in several events. A private upload with no event
references has a count of zero, including after event deletion. Individual grants can still
give access to a material with a zero count. Attached names open through the existing access checks.
Files show the upload date and size in decimal megabytes (1 MB = 1,000,000 bytes).
External links have a dash in the size column. Links use the earliest recorded addition among their
current events, with a dash if the original date is unknown. The function caches the bucket
listing for one minute. Paging through the user directory reads only users.
Previously issued signed read URLs remain valid until expiry.

Give the function identity the uploader role **on the materials bucket**, keep anonymous
access disabled, and allow CORS PUT from the canonical site with the Content-Type and
If-None-Match headers. The server verifies new objects before making an event visible.
Only an administrator can obtain a signed upload URL. The event document is authoritative
for listings and downloads. The administrative catalog is independent of the owner email.
The first administrative listing backfills older events. The directory migration can also
run this step before deployment or after a rollback. Large participant lists are indexed
in resumable batches after the event commits and before invitations are sent.

New participant grants enqueue individual Postbox notices in the same transaction as the
event revision. Dispatch skips withdrawn grants and checks the event revision again
in the transaction that registers a new recipient. The invitation date appears
as the registration date; the last visit stays blank until an authenticated visit.
Email identifies the event by its localized type and shared title when available. Its individual link signs the recipient in
once within 15 minutes and opens the event in the cabinet. Opening a link with an active
session checks the current audience. A signed-out visitor using an old invitation without a
credential, an expired link or a withdrawn grant receives the standard 404. Removing and
restoring access does not revive an old sign-in credential.
Editing event content or resubmitting the same form does
not issue new notices. Removing a participant and granting them access again to that event
also keeps the original invitation history.
Delivery is attempted immediately. Configure a timer with payload `event-notices` and
cron `0/5 * ? * * *` on the same private function to process pending recipients and retry
definite delivery rejections. If cleanup fails, the queue records the rejected attempt's
token hash so a retry can release only that claim. The timer starts with the oldest
eligible jobs and resumes unfinished batches at the next recipient. A pass may span
several timer ticks. Each unsuccessful full pass increases the retry delay from
five minutes up to one hour.
An ambiguous Postbox outcome is logged and keeps its
durable send claim. This prioritizes avoiding duplicate notices over retrying an email
that Postbox might already have accepted.

Publish directly from a local file. The operator command snapshots it on local disk,
hashes its contents with SHA-256 and reserves the material ID for those bytes.
The CLI uploads to a content-addressed key, preserving the file's media type.
Access can be granted after the upload finishes. A retry with the same file reuses
the object. Bucket versioning is unnecessary. The bucket has a 10 GiB size cap.
Keep operator uploads and participant lists private.

Set `DOCUMENT_API_ENDPOINT` to the function's endpoint and use your configured
`yc` identity. Keep attendee lists and uploads outside the public repository.

```sh
export MATERIALS_BUCKET=zavarov-com-profile-materials
node account/manage-materials.mjs publish strategy ~/Movies/webinar.mp4 'Вебинар о стратегии' 'Strategy webinar'
node account/manage-materials.mjs grant strategy ~/Documents/participants.txt
node account/manage-materials.mjs revoke strategy ~/Documents/withdrawn.txt
node account/manage-materials.mjs rename strategy 'Стратегия продукта' 'Product strategy'
```

Use a new material ID for different bytes. Existing catalog entries and grants
keep their original object keys. Use `rename` to change their titles. Repeat
`grant` or `revoke` for just the affected addresses. An omitted English title
falls back to the original title.

The stable link `/profile/materials/strategy` checks the session and current
grant on each opening. Guests and unassigned accounts receive HTTP 404. The
function obtains a two-hour signed GET URL using its runtime identity. The browser
reads the private object directly, including byte-range requests for video.
A previously issued storage URL remains usable until expiry, even after revocation.

[Postbox identity setup](https://yandex.cloud/ru/docs/postbox/quickstart) ·
[API Gateway custom domains](https://yandex.cloud/ru/docs/api-gateway/operations/api-gw-domains) ·
[Object Storage signed URLs](https://yandex.cloud/ru/docs/storage/concepts/pre-signed-urls)

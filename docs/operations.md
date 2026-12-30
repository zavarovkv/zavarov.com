# Site operations

Build, translation and validation contracts for [zavarov.com](../README.md). Theme behavior is indexed in the [feature guide](../themes/hugo-mini/docs/advanced-features.md).

## Commands

```bash
hugo server                              # Hugo only; does not refresh search
npm run dev                              # Refresh project counters, start Hugo and watch the search index
npm run build                            # Refresh project counters, build Hugo strictly and index search
npm run build:site                       # Build + index without fetching counters
npm run index-search                     # Reindex existing public/ output
hugo --minify                            # Hugo only; no search indexing
npm run translate                        # Translate new or changed content
npm run translate:force                  # Re-translate all content
npm run translate -- blog/brandage.md    # Translate one file
npm run fetch-telegram-reactions         # Update Telegram statistics
npm run fetch-github-stars                # Update project star counts
npm run fetch-npm-downloads               # Update all-time Beauty.css package downloads
npm run fetch-metkaid-markings            # Update the Metka verified PDF count
npm run vendor-mermaid                   # Refresh the local Mermaid bundle
npm run check                            # Validate content and local links
npm run check:syntax                     # Check all authored JavaScript
npm test                                 # Test the site and theme without API calls
npm run test:theme                       # Run only the theme's regression tests
npm run test:browser                     # Chromium/WebKit layout and print checks
npm run translate -- --dry-run            # Inspect pending translations/deletions
npm run translate -- --allow-stale        # Keep existing EN if the API is unavailable
```

Automatic translation requires an `OPENAI_API_KEY`. Building and previewing
the committed Russian and English pages does not require an API key.

## Consultation account

Both languages use `https://zavarov.com/profile`. A Yandex Cloud Function sends a
15-minute sign-in link from `info@zavarov.com` through Postbox. Opening the email link takes the recipient directly to the profile and starts a 30-day session. Guests receive
HTTP 404. The profile lists the materials granted to the signed-in address. Each opening checks the grant before redirecting to the private file in Object Storage or to the external site for a shared link.
Administrators create and edit seminars and consultations in the Events table. Each event shares its recording, files and links with its participant list. New participants are added to the user directory and receive an individual email.

Hugo publishes the form and the shared RU/EN layout. The site check rejects static profile files. YDB stores
link and session hashes, rate limits and confirmed account records. The configured owner sees cached Google Analytics 4 and cloud billing figures above the user directory at the same profile URL. Deployment,
verification and storage boundaries are in [the account guide](../account/README.md).

## Search

Pagefind 1.6.0 indexes the generated HTML after every build. `npm run dev`
refreshes it after Hugo rebuilds; `npm run build` and `npm run build:site`
clean stale output, build and recreate `public/pagefind/`. CI uses this same
pipeline and publishes the whole directory. Plain Hugo commands do not run Pagefind.
Wait for **Search index updated**, then reload an open search after content edits.
For a missing local index, restart the preview with `npm run dev`; an HTTP 404 at
`/pagefind/pagefind-entry.json` confirms that the index is not being served.

The theme owns the dialog, index markers and build helper. Russian and English
results stay separate. Published articles and ordinary pages are included;
hidden/noindex/search=false pages, drafts, future/expired pages and site
navigation are excluded. `search = false` in front matter removes a page only
from local search. No translations or source hashes change during indexing.

Open with the magnifier, mobile menu, `Cmd/Ctrl+K` or `/`; arrows select results,
Enter opens and Escape closes. Search assets are self-hosted and loaded on demand.
Failed downloads show the ordinary empty state; Enter, editing or reopening retries.
See the theme's [search guide](../themes/hugo-mini/docs/search.md) for setup,
customization, hosting and language details.

## Content workflow

### Featured homepage articles

Both manually maintained homepage files use the theme's `featured-posts` shortcode.
The `randomLabel` option adds “Рандом” or “Random” to the left of the archive link on desktop and above it on mobile. Its choices come from the full public article list in that language.
The `columns="2"` option gives featured articles two independent columns above `48rem`. The first four articles appear on the left and the next four on the right.
Mobile uses one column. Hugo Mini and Beauty.css follow in a single list on all screens.
The Talks section below the projects uses the theme's article list and Beauty notes.
Add a `talk` shortcode to each homepage's list with the localized `title`, `url`, `event`, `city` and ISO `date`.
It opens the talk in a new tab, keeps the external arrow with the last word and formats the date in the page language.
The shared `params.featuredPosts` list in `config.toml` selects the articles and their
display order for Russian and English:

```toml
[params]
featuredPosts = [
  "/blog/10-evils",
  "/blog/brandage",
  "/blog/nps-csi",
  "/blog/people",
  "/blog/kotler",
  "/blog/product-strategy",
  "/blog/text",
  "/blog/second-brain",
]
```

Change this list to add, remove or reorder an article. References are Hugo content
paths, without a language prefix or file extension, rather than the public URLs.
The theme resolves each title and URL in the homepage's language and skips missing,
hidden and non-post pages; Hugo excludes drafts and future posts in production.
Duplicates appear only once. An empty or unavailable selection renders no block.

The link to all articles remains below the selection, and the full archive keeps
its existing category and date ordering. Changing this list does not modify article
front matter or trigger new translations. See the theme's
[featured articles reference](../themes/hugo-mini/docs/content.md#featured-articles).

### CV

`content/ru/cv.md` owns the resume at `/cv/`. Role and contacts live in front matter;
experience, education and mentoring remain in the Markdown body. `type = "resume"`
selects the site-owned templates and scopes their heading hook. `noindex = true`
keeps the page out of the sitemap and local search while leaving its URL accessible.

The CV belongs to this site, not Hugo Mini:

- `layouts/resume/single.html` reuses the theme shell, fonts and typography without navigation, footer or search.
- `layouts/resume/_shortcodes/resume-*.html` renders jobs and dated records.
- `layouts/resume/_markup/render-heading.html` formats only CV headings.
- `assets/css/resume.css` supplies the responsive layout and A4 print rules, loaded only on the CV.
- `tests/browser/resume.spec.mjs` checks contacts, narrow screens, heading navigation and printing on the published CV.

Keep short ASCII section IDs and the existing `resume-group-heading` result headings.
Company headings opt into the theme's generic `data-heading-scroll` behavior; clicking
the name clears the fragment.

Use **Cmd/Ctrl+P → Save as PDF**, with browser headers/footers disabled. Print uses
A4, 16 mm margins and the selected fonts; review every page after substantial edits.
The English CV at `/en/cv/` uses the same templates, print layout and indexing rules.
Both versions print directly from the browser.

### Translations

Russian content in `content/ru/` is the source of truth.

English pages in `content/en/` are committed translations. The optional OpenAI
workflow refreshes generated translations when the Russian source hash changes.
Do not edit generated files casually; `content/en/_index.md` is maintained by hand.
The restored bookshelf and its reviews were translated and reviewed locally.
They carry the same validated `source_hash` metadata and build without an API.

An explicitly requested structure-only cleanup may reuse the existing English
prose without an API call. Review each RU/EN pair's headings, lists, paragraphs,
footnotes and media; preserve translated captions, code comments and conventional
English book-title italics. Verify links, source code and front matter before
updating the reviewed file's `source_hash`; never advance hashes just to suppress
pending translations. Use native Markdown footnotes in both languages and check
that every reference resolves to the intended source.

Translation validates TOML and preserves every front-matter field except `title` and `description`. A failed response leaves the entire batch unchanged. Local translation commands fail by default; CI uses `--allow-stale` to warn and build with available translations when credentials are missing, the API fails, or a response is rejected. No EN files or hashes change in this fallback, so pending updates are retried on the next run. New posts may temporarily be available only in Russian. Source parsing, file writes, Hugo, and link checks remain strict.

Generated EN files whose RU sources were removed are pruned during a full successful run; manual pages and `_index.md` files are preserved. Pruning is also deferred if a translation batch fails.

Source hashes retain Markdown whitespace and normalize only CRLF line endings. `scripts/translation-baseline.json` is a fixed migration snapshot for the previous hashes: it avoids retranslating unchanged posts without rewriting existing EN files. Do not regenerate this snapshot after editing sources.

Posts use Markdown with TOML front matter:

```toml
+++
title = "Post title"
slug = "post-slug"
date = 2026-01-01
description = "Short description"
categories = ["Категория"]
+++
```

Optional fields include `draft`, `hidden`, `pinned`, `telegram_post`, `math`, and `mermaid`.

Only Hugo Mini and Beauty.css show GitHub stars next to their repository links.
Beauty.css also shows [total npm downloads](../themes/hugo-mini/docs/homepage.md#npm-downloads).
The Metka counter is currently off the homepage. Its snapshot still tracks newly marked, verified PDF copies recorded by GA4
since 2026-12-25. Only `pdf_mark_success` counts. Checking a file or downloading
the same copy again adds nothing. Analytics opt-outs and blocked requests can
make this lower than actual usage. The [hourly collector](../account/README.md#owner-analytics)
keeps Google credentials in Lockbox. The blog fetches only the public aggregate.
The collector runs at minute 17 of each hour. At minute 27 GitHub Actions
checks for a higher total. Only an increase starts the tests and site build.
Scheduled runs skip translation and Telegram.

`npm run dev` and `npm run build` run `npm run fetch-counters` first. CI saves
`data/github_stars.json`, `data/npm_downloads.json` and `data/metkaid.json` after a successful build.
An API failure keeps the previous value. Plain Hugo and `npm run build:site`
use the saved counts without a network request.

## Project structure

```text
content/                 Russian sources and English translations
data/                    Shared book records and saved public counters
account/function/        Private profile, sign-in links and material downloads
account/deploy/          API Gateway routes and YDB table schema
account/manage-materials.mjs  Operator CLI for publishing files and managing access
assets/css/, assets/js/  Account navigation, sign-in form behavior and CV styles
assets/private-fonts/    Ignored licensed fonts for the optional site profile
static/                  Images, datasets, and CNAME
scripts/                 Translation and asset-vendoring scripts
layouts/                 Account form and profile shell, custom CV, consultation price and site hooks
i18n/                    Account UI strings and category name overrides
themes/hugo-mini/        Theme submodule
docs/                    Site content maintenance notes
tests/                   Site integration and script tests
config.toml              Hugo and site configuration
```

Reusable layouts, styles, scripts, fonts, shortcodes, SEO templates, KaTeX, and social-sharing assets belong to the theme. Site-specific content and configuration remain in this repository.

Language content is selected by explicit `module.mounts.sites.matrix` mounts;
`locale` and `label` use Hugo's current language configuration. Per-language
`params.ogLocale` preserves regional Open Graph values on older supported Hugo
versions. Keep the theme's minimum independent of the consuming site's version.

The reading shelf is documented in [docs/books.md](books.md). Its reading
history is stored once; localized titles and authors are display overrides on
the same records. Reviews use ordinary Markdown and the shared article layout.

The pinned npm dependencies are build/development tools: Mermaid supplies the local diagram
modules, Pagefind indexes search, OpenAI powers the optional translator, parsers validate content and local asset references,
and Playwright runs browser checks. The theme requires no npm installation for ordinary Hugo builds,
and its Beauty.css foundation has no runtime dependencies.
Sharing assets are minified and fingerprinted by Hugo only when sharing is enabled.

Mermaid is pinned to 12.2.0 in `package-lock.json`; CI audits npm dependencies on each run.
The theme explicitly retains Dagre, classic styling and the previous flowchart label widths, preserving
the existing diagrams' geometry instead of adopting Mermaid 12's ELK/neo defaults. Mermaid 12 requires
ES2024-capable browsers (including Safari 17.4+); loading failures leave readable diagram source.
The theme's standalone KaTeX remains at 0.18.2. Details and the regression check are documented in
[the theme's asset maintenance guide](../themes/hugo-mini/docs/vendor-assets.md#katex).

## Deployment

Pushes to `main` publish the checked Hugo build to the Yandex Object Storage
bucket behind `zavarov.com`. Fonts, CSS and JavaScript with a full SHA-256 fingerprint
in the URL have a one-year immutable HTTP cache. The publisher sends fingerprinted OTF
files with `Content-Encoding: gzip` and compares the compressed bytes on subsequent
deployments. The local build and decoded fonts keep their original bytes. The publisher
repairs stale headers even if the bytes match. The Pagefind manifest keeps `no-cache`.
The publisher retains superseded fingerprinted styles,
scripts, fonts and content-addressed Pagefind metadata and shards for seven days from the deployment that retires them. The next
deployment after that deadline prunes them. Publication state lives in the site
bucket at `.deploy/retired-assets.json`. GitHub Pages receives a separately built
and checked Inter fallback in a single-commit `gh-pages` branch. The private
account function is deployed separately using the [account guide](../account/README.md).

The publisher compares local bytes with the listed object sizes and ETags, so
rebuilding identical output requires no uploads. It uploads changed assets first,
then the search manifest, then HTML. After successful uploads it removes obsolete
objects and updates the retention ledger only when its entries change.

All external actions are pinned to reviewed commit SHAs and use the Node.js 24
action runtime. Site scripts continue to run on Node.js 22. Checkout credentials
are retained only in the publishing job that commits generated updates.

The workflow installs dependencies, updates English translations and public counters,
builds the site, verifies self-hosted assets, and publishes `public/`.

The deploy job checks that its commit is still at the tip of `main` before uploading.
It commits generated updates only after both publications succeed. A failed upload
leaves the previous snapshot in Git so the next scheduled check can detect new markings.
Retry a failed deployment while its commit is current. To republish the saved content
from the latest `main`, use **Actions → GitHub Pages → Run workflow**. This manual run
uses `build:site` and skips translations, counter refreshes and generated commits.

Pull requests run the same regression tests against Hugo 0.154.5 and the latest
release. Deployment keeps the pinned version so toolchain updates remain explicit.

The build uses the workflow's existing GitHub token for star counts. An API failure keeps the committed snapshot. Link checks cover rendered relative and same-origin absolute URLs, resource query strings, HTML/SVG anchors, duplicate IDs, and empty builds. Local scripts and stylesheets with `integrity` metadata are also checked against their generated bytes, using the strongest advertised hash as browsers do. To verify a fresh build without stale local output, use `npm run build:site -- --destination /tmp/blog-check` followed by `npm run check -- --public-dir /tmp/blog-check` (choose an empty destination).

Set the `OPENAI_API_KEY` GitHub Actions secret to enable automatic translation. Without it, deployment continues using the committed EN content.

## Search metadata

Search-only titles for selected pages live in language-specific `config.toml`
cascades. They leave headings and translation hashes intact. The bilingual
`blog/hugo-mini.md` post uses each language's `miniDemoURL` and a shared local
GIF. Both previews are public at `/hugo-mini/` and `/en/hugo-mini/`.
`hidden = true` keeps them out of navigation, search and feeds.
`noindex = true` requests that search engines skip them and excludes them
from the sitemap. Remove both flags when listing the post.

`layouts/sitemapindex.xml` uses the theme's URL set for all languages at the
root. Submit `https://zavarov.com/sitemap.xml` to Google Search Console and
Yandex Webmaster. Keep the existing ownership tags in `custom_head.html`.
CI runs `node themes/hugo-mini/scripts/check-seo.mjs public https://zavarov.com/`
after a clean build, including on the Inter fallback with its output directory.
The check verifies reciprocal language links on translated pages, allows
untranslated sources, skips aliases and noindex pages, and keeps unlisted
reviews in the sitemap.

## Generated outputs

Each build produces:

- HTML pages in Russian and English
- RSS and JSON feeds
- `sitemap.xml` and `robots.txt`
- Localized `llms.txt`
- Pagefind search index in `public/pagefind/` when using the npm build commands
- Open Graph and structured metadata

Russian pages use root-level URLs such as `/blog/` and `/:slug/`. English pages use the `/en/` prefix.

## Regression contracts

New translation responses must preserve fenced/inline code, math, destinations of links and images, shortcode tags, Mermaid bodies, and HTML structure/technical attributes. Descriptions and HTML `alt`, `title`, `aria-label`, and `placeholder` keep their presence and whether they contain text. Prose and link labels may be translated, but elements containing text must keep nonempty text. A violation rejects the complete batch before writing a file or advancing its source hash. Existing hash-matched translations retain the metadata validation policy. This check does not trigger a bulk retranslation of historical content.

Image shortcode alt text and captions and Mermaid captions may be translated. The diagram body and technical attributes stay protected.

The CV shortcodes also allow translation of visible labels and date ranges. Their argument names, links, Markdown structure and year values remain protected.

Resource checks include responsive `srcset`/`imagesrcset`, inline styles, stylesheet `url()`, `@import`, and `image-set()`. CSS paths resolve from the stylesheet; inline references honor the HTML base URL. Every emitted stylesheet is checked once. External URLs and embedded data are not fetched. This check does not parse JavaScript module graphs; the blog browser suite loads the published diagram entry and its chunks. Hugo Mini tests delayed and failed downloads.

Install browsers once with `npx playwright install chromium webkit`, then run `npm run test:browser`. The suite uses an isolated production build of the blog. It exercises RU/EN search, the reading shelf, article navigation, side notes, the local diagram bundle, editorial typography and the printable CV. For the licensed profile, run `BROWSER_HUGO_CONFIG=config.toml,config/fonts/als-story.toml,config/fonts/sourdine.toml,config/fonts/mirta.toml npm run test:browser`. CI checks Inter on PRs and the selected production profile before deployment; no licensed fonts or traces are published as artifacts. `PLAYWRIGHT_CHROMIUM_CHANNEL=chrome` selects installed Chrome locally.

Quotation checks use a published Markdown quotation and the attributed consultation testimonial. Shared behavior and failure modes are tested in Hugo Mini.

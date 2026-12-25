# zavarov.com

Source and content for [Konstantin Zavarov's blog](https://zavarov.com/) about product management. Built with [Hugo](https://gohugo.io/), [Hugo Mini](https://github.com/zavarovkv/hugo-mini) and [Beauty.css](https://github.com/zavarovkv/beauty-css).

## Included

- **Content:** Russian and English articles, a curated homepage selection, projects, a bookshelf and a printable CV.
- **Reading:** responsive typography, light and dark modes, margin notes and print styles.
- **Rich posts:** quotations, code, math, diagrams and Telegram comments.
- **Consultation account:** passwordless sign-in and private recordings or handouts shared with selected participants.
- **Discovery:** full-text Pagefind search, [search metadata and a bilingual sitemap](docs/operations.md#search-metadata), share cards, RSS, JSON Feed and localized `llms.txt`.
- **Delivery:** Yandex Object Storage with a GitHub Pages fallback, automatic translation and build, link and browser checks.

[Theme feature index](themes/hugo-mini/docs/advanced-features.md).

## Run locally

Requires **Hugo Extended 0.154.5+** and **Node.js 22.12+**.

```bash
git clone --recursive https://github.com/zavarovkv/zavarov.com.git
cd zavarov.com
npm ci
npm run dev
```

Open <http://localhost:1313/>. Existing clones need `git submodule update --init`.
`npm ci` prepares Mermaid; building committed content needs no API key.

```bash
npm run build   # Refresh stars, npm downloads and MetkaID markings, build Hugo and index search
npm test        # Site and theme tests
npm run check   # Validate generated pages, links and assets
```

## Fonts

Production uses **ALS Story** for text, **ALS Sourdine** for H1, article H2 and drop caps, and
**ALS Mirta** for quotations. Local builds use **Inter** by default.
Code blocks in both languages use self-hosted **OpenMono Regular 400** with ligatures disabled.

The main site serves its licensed fonts from Yandex Object Storage. The GitHub Pages fallback uses Inter. See [font setup and deployment](docs/site-fonts.md).

## Ownership

- **Site:** content, data, configuration, translations, deployment, the [consultation account](docs/operations.md#consultation-account) and the [custom CV](docs/operations.md#cv).
- **Hugo Mini submodule:** layouts, UI, scripts, font loading and integrations.
- **Beauty.css:** shared typography, forms and tables.

Change shared behavior upstream: Beauty.css → theme → site's submodule pointer.
Russian articles are the source; English articles are generated. Both homepage `_index.md` files are maintained by hand.

## Documentation

- [Operations](docs/operations.md) — homepage selection, commands, translation, deployment and checks.
- [Bookshelf](docs/books.md) — book records, translations and reviews.
- [Fonts](docs/site-fonts.md) — licensed profiles and local preview.
- [Theme features](themes/hugo-mini/docs/advanced-features.md) — components and configuration.

Pushes to `main` deploy through [GitHub Actions](.github/workflows/gh-pages.yml).

## License

Original content is [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). See [LICENSE](LICENSE) for site assets and [the theme license](themes/hugo-mini/LICENSE) for Hugo Mini's MIT terms.

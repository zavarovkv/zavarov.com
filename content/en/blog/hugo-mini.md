+++
title = "Hugo Mini — a Hugo theme for personal blogs"
slug = "hugo-mini"
date = "2026-12-24T06:31:50+03:00"
description = "How I moved my blog from WordPress to Hugo, added margin notes, wide diagrams and bilingual search, and how to start your own blog with Hugo Mini."
categories = [ "productivity" ]
hidden = true
noindex = true
source_hash = "b83805cacfc2ed3330d04f792e1afd1e5f1921af96e410f15df83dd1705b4e2b"
+++

Writing got easier when I moved [my blog](https://zavarov.com/) from WordPress to [Hugo](https://gohugo.io/). I open a plain Markdown file, write and push my changes to Git. The blog builds and publishes itself from there.

Getting the reading experience right took a little more work. I found a comfortable line length, only to discover that my diagram no longer fit. I moved footnotes into the margins, only to run out of room on a phone. When I added an English version, I wanted readers to be able to search without having to choose between two copies of the same article in different languages.

That’s how the templates and settings I used for my blog grew into [Hugo Mini](https://github.com/zavarovkv/hugo-mini). You’re reading an article built with the theme right now. The [demo]({{< param "miniDemoURL" >}}) shows how it looks on another site.

{{< image src="/images/hugo-mini-v13.gif" alt="Hugo Mini pages on desktop and mobile in light and dark modes" wide=true >}}

## How much space does an article need?

On a large screen, I gave the text a 720-pixel column. That makes it easier for me to find the start of the next line. On phones, I set 20-pixel margins on each side and aligned the text to the left. Justified text often left wide gaps between words on a narrow screen.

The space on the right came in handy for footnotes.[^note] On a wide screen, you can read a note without losing your place. Narrow the window and click the footnote number to jump to the end of the article.

[^note]: This is an ordinary Markdown footnote. I only write it once in the source file. In print, it appears at the end of the article too.

I took the opposite approach with diagrams. In the [Mermaid example]({{< param "miniDemoURL" >}}mermaid-demo/), the diagram extends into both margins. The labels stay legible and the next paragraph returns to the usual width. You can do the same with an illustration or a long block of code.

## What I stopped fixing by hand

My [Beauty.css](https://github.com/zavarovkv/beauty-css) library handles typography. The theme ships with Inter. For my own blog, I added Story for body text, Sourdine for headings and Mirta for quotations.

One of my favorite details is the nonbreaking space. For example, I type “720 px” with an ordinary space in the source file. At build time, the theme keeps the number and its unit on the same line. In English titles, articles stay with the words that follow them. The original Markdown, code, link destinations and formulas stay intact.

## What the browser loads

Hugo builds complete HTML pages from Markdown and templates ahead of time. All I need to publish them is static hosting. I can do without a database or a frontend framework. Try turning off JavaScript. You can still read the article.

During the build, Hugo combines and minifies the stylesheets, adds a hash to the filename, generates an RSS feed and creates Open Graph cards for article links. Fonts load from the same domain as the page.

Dark mode follows the system preference and remembers the reader’s choice. KaTeX loads on pages with formulas and Mermaid on pages with diagrams. If you enable Telegram comments or analytics, the browser will make requests to external services. Both integrations are off by default.

## One blog in two languages

I keep the Russian and English texts in separate directories. Each version has its own HTML and URL. You can share a direct link to the English article. If you switch languages at the bottom of this page, you’ll see the same article in the other language.

Hugo pairs the translations at build time. Mini adds a language switcher and `hreflang` links for search engines. I use a separate script to prepare translations for my blog. The theme works with the texts you provide and needs no API key.

Try opening search and typing `Hugo Mini`. You’ll see results in the selected language. The [Pagefind]({{< param "miniDemoURL" >}}pagefind-search/) index is built alongside the site, and the browser processes your queries.

## How to start your own blog

The easiest way is to open the [starter project](https://github.com/zavarovkv/hugo-mini/tree/main/starter) and click **Deploy to Vercel**. Vercel will create a repository and publish the blog. Then you can change the title, introduce yourself and replace the sample article with your own.

For the Vercel build, I pinned the Hugo version and the exact theme commit. The build script checks the Hugo archive’s checksum and the commit ID. The next time I publish, the blog will build with the same versions.

To try the theme locally with search enabled, you’ll need Hugo Extended 0.146 or later, Git and Node.js 22.12 or later.

```bash
hugo new site myblog
cd myblog
git init
git submodule add https://github.com/zavarovkv/hugo-mini.git themes/hugo-mini
cp themes/hugo-mini/starter/hugo.toml hugo.toml
cp -R themes/hugo-mini/starter/content/. content/
cp themes/hugo-mini/starter/package*.json .
npm ci
npm run dev
```

Open `http://localhost:1313/`. You can change the blog title and author’s name in `hugo.toml`. The articles are in `content/blog/`. If you already have a Hugo site, the [documentation](https://github.com/zavarovkv/hugo-mini/blob/main/docs/configuration.md#installation) explains how to install the theme separately.

---

I built Mini for personal blogs, long articles and technical notes. For an online store or a site where people drag and drop dozens of components to assemble a page, I’d pick a different tool. Here, I can still get started by opening a text file.

You can find the theme in the [Hugo Themes catalog](https://themes.gohugo.io/themes/hugo-mini/). It’s available under the MIT license. You’re welcome to use it in your own projects, adapt it and contribute fixes. If you find the theme useful, I’d appreciate a star for <a href="https://github.com/zavarovkv/hugo-mini" target="_blank" rel="noopener" referrerpolicy="origin">Hugo Mini on GitHub</a>.

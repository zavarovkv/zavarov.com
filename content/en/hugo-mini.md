+++
title = "Hugo Mini — a Hugo theme for personal blogs"
description = "How I built a theme for long articles in two languages. Try margin notes, wide diagrams and Pagefind search in the Hugo Mini demo."
sideNotes = true
source_hash = "ee28e6ec3eb332a60c75a05aab946f69a92ea672106b17e49bcb34beaf8f2f4e"
+++

When I moved my blog from WordPress to Hugo, my posts became plain Markdown files. That gave me a chance to think about what makes a long article easy to read on a phone, where to put footnotes and what to do with a diagram wider than a line of text. Those questions led me to build [Hugo Mini](https://github.com/zavarovkv/hugo-mini).

You’re already reading a page built with this theme. In the [demo]({{< param "miniDemoURL" >}}), you can see how it works on another blog, switch languages and try the search.

{{< image src="/images/hugo-mini-v13.gif" alt="Hugo Mini pages on desktop and mobile in light and dark modes" wide=true >}}

## How an article fits on the page

I kept the text column 720 pixels wide. When I need to explain a term or cite a source, I add a regular Markdown footnote.[^note] On a wide screen, it appears in the margin beside the line it refers to. Narrow the window and the note moves to the end of the page.

[^note]: This is what a footnote looks like. In print, it also appears at the end of the page.

Diagrams pose the opposite problem. Sometimes a diagram needs more room than the text if its labels are to stay legible. In the [Mermaid example]({{< param "miniDemoURL" >}}mermaid-demo/), the wide diagram extends into both margins. The next paragraph returns to the usual width.

My [Beauty.css](https://github.com/zavarovkv/beauty-css) library handles typography. The theme ships with Inter. I added Story, Sourdine and Mirta separately for my own blog.

## Two languages, one search

Each article has a separate URL for each language. Try switching languages at the bottom of this page. You’ll stay on the same article. If you search for `Hugo Mini`, you’ll see results in the selected language. The [Pagefind]({{< param "miniDemoURL" >}}pagefind-search/) index is built alongside the site, and the browser processes your queries.

## How to start your own blog

You can [deploy a starter blog to Vercel](https://github.com/zavarovkv/hugo-mini/tree/main/starter) or [install the theme in an existing Hugo project](https://github.com/zavarovkv/hugo-mini#quick-start). All you need to write your first post is Markdown.

If you find the theme useful, please star <a href="https://github.com/zavarovkv/hugo-mini" target="_blank" rel="noopener" referrerpolicy="origin">Hugo Mini on GitHub</a>.

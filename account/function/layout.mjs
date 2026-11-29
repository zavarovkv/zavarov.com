import { parse, serialize, serializeOuter } from 'parse5';

const slot = '<template id="account-content"></template>';
const attr = (node, name) => node?.attrs?.find(a => a.name === name)?.value;
const local = path => path?.startsWith('/') && !path.startsWith('//');
const script = node => node.tagName === 'script' && local(attr(node, 'src')) && attr(node, 'integrity');

// Keep the shared navigation, fonts and site code. Public-page analytics and SEO
// metadata have no place on a personal page. Parse the trusted build once per revision.
export function prepareLayout(html, lang) {
  const document = parse(html);
  const root = document.childNodes.find(n => n.tagName === 'html');
  if (!root || attr(root, 'lang') !== lang) throw new Error('Unexpected layout language');
  root.attrs = root.attrs.filter(a => a.name !== 'data-language-preference-entry');
  const head = root.childNodes.find(n => n.tagName === 'head');
  const body = root.childNodes.find(n => n.tagName === 'body');
  // Hugo emits absolute favicon URLs. Use the same assets on the origin serving the profile.
  const canonical = head.childNodes.find(n => n.tagName === 'link' && attr(n, 'rel') === 'canonical');
  const site = URL.parse(attr(canonical, 'href'));
  for (const node of head.childNodes) {
    if (node.tagName !== 'link' || !['icon', 'apple-touch-icon'].includes(attr(node, 'rel'))) continue;
    const href = node.attrs.find(a => a.name === 'href');
    const url = URL.parse(href?.value);
    if (site && url?.origin === site.origin) href.value = url.pathname + url.search + url.hash;
  }
  const preferences = head.childNodes.find(n => script(n) && attr(n, 'data-account-preferences') !== undefined);
  if (!preferences) throw new Error('Missing theme preferences');
  head.childNodes = head.childNodes.filter(n =>
    n.tagName === 'meta' && (attr(n, 'charset') || attr(n, 'name') === 'viewport') ||
    n.tagName === 'link' && local(attr(n, 'href')) && ['stylesheet', 'preload', 'icon', 'apple-touch-icon'].includes(attr(n, 'rel')) ||
    n.tagName === 'style' || n.tagName === 'title');
  head.childNodes.splice(2, 0, preferences);
  const title = head.childNodes.find(n => n.tagName === 'title');
  const titleSlot = serializeOuter(title);
  body.childNodes = body.childNodes.filter(n => ['header', 'main', 'footer', 'dialog'].includes(n.tagName) || script(n));
  const main = body.childNodes.find(n => n.tagName === 'main');
  const notFound = main?.childNodes.find(n => n.tagName === 'template' && attr(n, 'id') === 'account-not-found');
  if (!notFound) throw new Error('Missing account 404 template');
  const notFoundContent = serialize(notFound.content);
  main.childNodes = main.childNodes.filter(n => n !== notFound);
  function compile() {
    const [before, after, extra] = serialize(document).split(slot);
    if (after === undefined || extra !== undefined) throw new Error('Missing or duplicate account content slot');
    return (pageTitle, content = notFoundContent) =>
      before.replace(titleSlot, () => '<title>' + pageTitle + ' · zavarov.com</title>') + content + after;
  }
  const header = body.childNodes.find(n => n.tagName === 'header');
  const profile = header?.childNodes.find(n => n.tagName === 'template' && attr(n, 'id') === 'profile-header');
  // The static site and function deploy independently. Older shells only have the blog header.
  if (!profile) return { blog: compile() };
  header.childNodes = header.childNodes.filter(n => n !== profile);
  const blog = compile();
  if (!profile.content.childNodes.some(n => n.tagName)) throw new Error('Empty profile header');
  header.childNodes = profile.content.childNodes;
  body.childNodes = body.childNodes.filter(n => n.tagName !== 'dialog' && attr(n, 'data-account-login') === undefined);
  return { blog, profile: compile() };
}

export function siteLayouts(base) {
  const cache = new Map();
  async function refresh(lang, entry) {
    const path = (lang === 'en' ? 'en/' : '') + 'account-layout.html';
    try {
      const response = await fetch(new URL(path, base), {
        redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: entry.etag ? { 'If-None-Match': entry.etag } : {},
      });
      if (response.status !== 304 || !entry.layouts) {
        if (!response.ok) throw new Error('Account layout unavailable');
        entry.layouts = prepareLayout(await response.text(), lang);
        entry.etag = response.headers.get('etag');
      }
      entry.until = Date.now() + 60_000;
      entry.staleUntil = Date.now() + 24 * 60 * 60 * 1000;
    } catch (error) {
      if (!entry.layouts || Date.now() >= entry.staleUntil) throw error;
      entry.until = Math.min(Date.now() + 10_000, entry.staleUntil);
    }
    return entry.layouts;
  }
  return async lang => {
    let entry = cache.get(lang);
    if (!entry) {
      entry = {};
      cache.set(lang, entry);
    }
    if (Date.now() < entry.until) return entry.layouts;
    entry.pending ??= refresh(lang, entry).finally(() => { entry.pending = undefined; });
    return entry.pending;
  };
}

export const getSiteLayout = siteLayouts(process.env.SITE_LAYOUT_ORIGIN);

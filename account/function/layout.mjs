import { parse, serialize, serializeOuter } from 'parse5';

const slot = '<template id="account-content"></template>';
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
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
  const [before, after, extra] = serialize(document).split(slot);
  if (after === undefined || extra !== undefined) throw new Error('Missing or duplicate account content slot');
  return (pageTitle, content = notFoundContent) =>
    before.replace(titleSlot, () => '<title>' + pageTitle + ' · zavarov.com</title>') + content + after;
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
      if (response.status !== 304 || !entry.render) {
        if (!response.ok) throw new Error('Account layout unavailable');
        entry.render = prepareLayout(await response.text(), lang);
        entry.etag = response.headers.get('etag');
      }
      entry.until = Date.now() + 60_000;
    } catch (error) {
      if (!entry.render) throw error;
      entry.until = Date.now() + 10_000;
    }
    return entry.render;
  }
  return async lang => {
    let entry = cache.get(lang);
    if (!entry) {
      entry = {};
      cache.set(lang, entry);
    }
    if (Date.now() < entry.until) return entry.render;
    entry.pending ??= refresh(lang, entry).finally(() => { entry.pending = undefined; });
    return entry.pending;
  };
}

export const getSiteLayout = siteLayouts(process.env.SITE_LAYOUT_ORIGIN);

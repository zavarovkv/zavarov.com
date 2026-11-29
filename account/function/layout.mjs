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
  return async lang => {
    const saved = cache.get(lang);
    if (saved && Date.now() < saved.until) return saved.render;
    const path = (lang === 'en' ? 'en/' : '') + 'account-layout.html';
    let response;
    try {
      response = await fetch(new URL(path, base), {
        redirect: 'error', signal: AbortSignal.timeout(5000),
        headers: saved?.etag ? { 'If-None-Match': saved.etag } : {},
      });
      if (!response.ok && response.status !== 304) throw new Error('Account layout unavailable');
    } catch (error) {
      if (!saved) throw error;
      saved.until = Date.now() + 10_000;
      return saved.render;
    }
    if (response.status === 304 && saved) {
      saved.until = Date.now() + 60_000;
      return saved.render;
    }
    const render = prepareLayout(await response.text(), lang);
    cache.set(lang, { render, etag: response.headers.get('etag'), until: Date.now() + 60_000 });
    return render;
  };
}

export const getSiteLayout = siteLayouts(process.env.SITE_LAYOUT_ORIGIN);

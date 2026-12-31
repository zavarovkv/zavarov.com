import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('the blog and demo share the Hugo Mini and Beauty.css project cards', async () => {
  for (const lang of ['ru', 'en']) {
    const cards = async root => {
      const source = await readFile(new URL(`../${root}content/${lang}/_index.md`, import.meta.url), 'utf8');
      return source.match(/{{< project name="(?:Hugo Mini|Beauty\.css)"[\s\S]*?{{< \/project >}}/g);
    };
    const blog = await cards('');
    assert.equal(blog?.length, 2, lang);
    assert.deepEqual(await cards('themes/hugo-mini/exampleSite/'), blog, lang);
  }
});

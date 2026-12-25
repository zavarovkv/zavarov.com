import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export async function fetchMarkings({
  file = new URL('../data/metkaid.json', import.meta.url), request = fetch, warn = console.warn,
} = {}) {
  const saved = JSON.parse(await readFile(file, 'utf8')).markings;
  if (!Number.isSafeInteger(saved) || saved < 0) throw new Error('Invalid saved MetkaID total');
  let markings;
  try {
    const response = await request('https://zavarov.com/profile/metkaid-marks.json', {
      redirect: 'error', signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    markings = (await response.json()).markings;
    if (!Number.isSafeInteger(markings) || markings < saved) throw new Error('Invalid or stale total');
  } catch (error) {
    warn('Keeping saved MetkaID total: ' + error.message);
    return;
  }
  if (markings !== saved) await writeFile(file, JSON.stringify({ markings }, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await fetchMarkings();

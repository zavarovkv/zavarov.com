import { linkId, objectKey } from './events.mjs';

export function materialInventory(events, individualItems, objects, lang) {
  const rows = new Map();
  function record(key, title, type, path) {
    let row = rows.get(key);
    if (!row) {
      row = { title, type, path, events: new Set(), added: null, size: null };
      rows.set(key, row);
    }
    return row;
  }
  for (const event of events) {
    const path = '/profile/events/' + event.id + '/';
    for (const asset of [event.video, ...event.files].filter(Boolean)) {
      const row = record(objectKey(event.id, asset), asset.name, asset === event.video ? 'video' : 'file', path + asset.id);
      row.size = asset.size ?? null;
      row.events.add(event.id);
    }
    for (const link of event.links) {
      const row = record(link.url, link.title || link.url, 'link', path + linkId(link.url));
      if (!row.events.size) row.added = link.added ?? null;
      else if (row.added !== null) row.added = link.added == null ? null : Math.min(row.added, link.added);
      row.events.add(event.id);
    }
  }
  for (const item of individualItems) {
    record(item.url || item.objectKey || 'material:' + item.id, item.title, item.url ? 'link' : 'file',
      '/profile/materials/' + encodeURIComponent(item.id));
  }
  for (const { key, added, size } of objects) {
    if (key.endsWith('/') || !(key.startsWith('events/') || key.startsWith('objects/sha256/'))) continue;
    const name = key.slice(key.lastIndexOf('/') + 1);
    const row = record(key, name, 'file', null);
    row.added = added;
    row.size = size ?? row.size;
  }
  return [...rows.values()].map(row => ({ ...row, events: row.events.size }))
    .sort((a, b) => (b.added ?? 0) - (a.added ?? 0) || a.title.localeCompare(b.title, lang));
}

#!/usr/bin/env node
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { parse as parseHTML } from "parse5";
import { parse as parseTOML } from "smol-toml";
import { listMarkdown, readDocument } from "./lib/content.mjs";
import parseSrcset from "parse-srcset";
import { cssReferences } from "./lib/asset-references.mjs";

async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(path));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

export function inspectHTML(html) {
  const ids = new Set();
  const elementIds = new Set();
  const duplicateIds = new Set();
  const links = [];
  const integrities = new Map();
  let base;
  function visit(node) {
    const attrs = Object.fromEntries((node.attrs || []).map(({ name, value }) => [name, value]));
    if (attrs.id) {
      if (elementIds.has(attrs.id)) duplicateIds.add(attrs.id);
      elementIds.add(attrs.id);
      ids.add(attrs.id);
    }
    if (node.tagName === "a" && attrs.name) ids.add(attrs.name);
    if (node.tagName === "base" && attrs.href && base === undefined) base = attrs.href;
    if (node.tagName !== "base") {
      for (const key of ["href", "src"]) if (attrs[key]) links.push(attrs[key]);
    }
    for (const key of ["srcset", "imagesrcset"]) {
      if (attrs[key]) links.push(...parseSrcset(attrs[key]).map(candidate => candidate.url));
    }
    if (attrs.style) links.push(...cssReferences(`x{${attrs.style}}`));
    if (node.tagName === "style") {
      links.push(...cssReferences((node.childNodes || []).map(child => child.value || "").join("")));
    }
    const resource = node.tagName === "script" ? attrs.src :
      node.tagName === "link" && /(?:^|\s)(?:stylesheet|preload|modulepreload)(?:\s|$)/i.test(attrs.rel || "") ? attrs.href : null;
    if (resource && attrs.integrity) {
      if (!integrities.has(resource)) integrities.set(resource, new Set());
      integrities.get(resource).add(attrs.integrity);
    }
    for (const child of node.childNodes || []) visit(child);
    // Inert template contents do not create page anchors or load resources.
  }
  visit(parseHTML(html));
  return { ids, duplicateIds, links, base, integrities };
}

export async function checkSite({ root = resolve(dirname(fileURLToPath(import.meta.url)), ".."), publicDir = resolve(root, "public"), baseURL } = {}) {
  const errors = [];
  const report = (message) => errors.push(message);
  baseURL ??= parseTOML(await readFile(join(root, "config.toml"), "utf8")).baseURL;
  const siteURL = new URL(baseURL);
  siteURL.pathname = siteURL.pathname.replace(/\/?$/, "/");
  const basePath = decodeURIComponent(siteURL.pathname);
  const directory = join(root, "content");
  for (const file of await listMarkdown(directory)) {
    const content = await readFile(join(directory, file), "utf8");
    if (file.startsWith("ru/") && /[\u0451\u0401]/u.test(content)) report(`${file}: contains a forbidden Russian letter`);
    try {
      const { data } = readDocument(content, file);
      if (file.includes("/blog/") && !file.endsWith("/_index.md")) {
        for (const key of ["title", "slug", "date", "description", "categories"]) {
          if (!Object.hasOwn(data, key)) report(`${file}: missing front matter field ${key}`);
        }
        if (data.categories !== undefined && (!Array.isArray(data.categories) || data.categories.some((item) => typeof item !== "string"))) report(`${file}: categories must be an array of strings`);
      }
      if (data.telegram_post !== undefined && (!Number.isSafeInteger(data.telegram_post) || data.telegram_post <= 0)) report(`${file}: telegram_post must be a positive integer, not a URL`);
    } catch (error) { report(error.message); }
  }

  let files;
  try { files = await walk(publicDir); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    report("public/ does not exist; run Hugo before this check");
    return errors;
  }
  for (const file of files) {
    const name = relative(publicDir, file).split(sep).join("/");
    if (/^(?:en\/)?profile(?:$|\/|\.html$)/.test(name)) {
      report(`${name}: /profile is reserved for authenticated responses`);
    }
  }
  const documents = new Map();
  const fileStats = new Map();
  const fileHashes = new Map();
  function cachedStat(path) {
    if (!fileStats.has(path)) fileStats.set(path, stat(path));
    return fileStats.get(path);
  }
  for (const file of files.filter((file) => file.endsWith(".html"))) {
    try { documents.set(file, inspectHTML(await readFile(file, "utf8"))); }
    catch (error) { report(`${relative(publicDir, file)}: ${error.message}`); }
  }
  if (!documents.size) report("No HTML pages found; run Hugo before this check");
  // Scan each emitted stylesheet once. Relative URLs resolve from the CSS file,
  // including imported sheets; inline styles resolve from their HTML document.
  for (const file of files.filter((file) => file.endsWith(".css"))) {
    try {
      documents.set(file, { links: cssReferences(await readFile(file, "utf8"), file), duplicateIds: [], integrities: new Map() });
    } catch (error) { report(`${relative(publicDir, file)}: ${error.message}`); }
  }
  for (const [file, document] of documents) {
    const name = relative(publicDir, file).split(sep).join("/");
    for (const id of document.duplicateIds) report(`${name}: duplicate element id ${id}`);
    // Output filenames may contain literal URL delimiters or percent signs.
    const route = name.split("/").map(encodeURIComponent).join("/").replace(/(^|\/)index\.html$/, "$1");
    const pageURL = new URL("./" + route, siteURL);
    let documentURL = pageURL;
    try { if (document.base) documentURL = new URL(document.base, pageURL); }
    catch { report(`${name}: malformed base URL ${document.base}`); continue; }
    for (const link of new Set(document.links)) {
      let url;
      try { url = new URL(link, documentURL); }
      catch { report(`${name}: malformed URL ${link}`); continue; }
      if (!["http:", "https:"].includes(url.protocol) || url.origin !== siteURL.origin) continue;
      let pathname;
      let fragment;
      try {
        pathname = decodeURIComponent(url.pathname);
        fragment = decodeURIComponent(url.hash.slice(1).split(":~:")[0]);
      } catch { report(`${name}: malformed URL encoding ${link}`); continue; }
      if (pathname.endsWith("/livereload.js")) continue;
      if (!pathname.startsWith(basePath)) {
        report(`${name}: local URL is outside the site base path: ${link}`);
        continue;
      }
      // The account shell switches language on the authenticated gateway route.
      if (/(?:^|\/)account-layout\.html$/.test(name) && pathname === basePath + "profile" &&
          ["?lang=ru", "?lang=en"].includes(url.search)) continue;
      let target = resolve(publicDir, pathname.slice(basePath.length));
      const targetPath = relative(publicDir, target);
      if (targetPath === ".." || targetPath.startsWith(".." + sep)) {
        report(`${name}: invalid local path ${link}`);
        continue;
      }
      try {
        if ((await cachedStat(target)).isDirectory()) target = join(target, "index.html");
        if (!(await cachedStat(target)).isFile()) throw Object.assign(new Error(), { code: "ENOENT" });
      } catch (error) {
        if (!["ENOENT", "ENOTDIR"].includes(error.code)) throw error;
        report(`${name}: missing output ${link}`);
        continue;
      }
      for (const integrity of document.integrities.get(link) || []) {
        const hashes = integrity.split(/\s+/).map(token => token.match(/^(sha256|sha384|sha512)-([A-Za-z0-9+/]+={0,2})$/)).filter(Boolean);
        if (!hashes.length) {
          report(`${name}: invalid integrity metadata ${link}`);
          continue;
        }
        // Browsers accept any matching digest of the strongest listed algorithm.
        // Cache by file and algorithm: the same bundle serves every page/language.
        const algorithm = hashes.map(match => match[1]).sort().at(-1);
        const key = `${target}\0${algorithm}`;
        if (!fileHashes.has(key)) {
          fileHashes.set(key, readFile(target).then(bytes => createHash(algorithm).update(bytes).digest("base64")));
        }
        const actual = await fileHashes.get(key);
        if (!hashes.some(match => match[1] === algorithm && Buffer.from(match[2], "base64").toString("base64") === actual)) {
          report(`${name}: integrity mismatch ${link} (${algorithm})`);
        }
      }
      if (fragment && /\.(?:html|svg)$/.test(target)) {
        if (!documents.has(target)) documents.set(target, inspectHTML(await readFile(target, "utf8")));
        if (!documents.get(target).ids.has(fragment)) report(`${name}: missing anchor ${link}`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--public-dir")) throw new Error("Usage: check-site.mjs [--public-dir PATH]");
  const errors = await checkSite(args.length ? { publicDir: resolve(args[1]) } : {});
  if (errors.length) {
    for (const error of errors) console.error(`- ${error}`);
    console.error(`Site check failed with ${errors.length} error(s).`);
    process.exitCode = 1;
  } else console.log("Site check passed.");
}

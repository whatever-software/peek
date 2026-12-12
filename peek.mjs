#!/usr/bin/env node
// peek: a pasted link as an iPhone's Messages draws it, so what is sent is
// what was checked.
//
//   peek <url> [out-dir]
//
// <url> is a live page (https://example.com/) or a local one
// (http://localhost:8080/, so the page's og: addresses are the local ones).
// It reads the page's HTML the way an unfurler does — no script is run —
// takes the og:/twitter: tags and the icon Messages would use
// (apple-touch-icon, then rel=icon, then /apple-touch-icon.png, then
// /favicon.ico), fetches the picture and the icon, and draws four PNGs at a
// phone's width (393 points, 3× pixels) into out-dir (default
// ./preview-shots):
//
//   large-light.png  large-dark.png   the picture on top, title, domain
//   small-light.png  small-dark.png   title and domain beside the icon
//
// It prints what it found and what is off (a missing og:image, a relative
// address, a picture not near 1.91:1 or under 600 wide, no icon). It exits 1
// when the page cannot be read, 2 on a bad command line, 0 otherwise: a
// warning is for the reviewer.
//
// Nothing of the page is trusted: its words are escaped into the card, its
// pictures go in only as data: URLs and only when they are images, and the
// card's own page carries a policy that runs no script and loads nothing
// from anywhere. The page, the picture and the icon are each read with a
// timeout and a size cap.
import { webkit } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const MAX_HTML = 2 << 20; // 2 MiB of a page, as an unfurler would read
const MAX_IMAGE = 8 << 20; // 8 MiB of a picture
const TIMEOUT = 15000;
// What Messages says it is when it fetches a card (it borrows these names).
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0';

const [target, outArg] = process.argv.slice(2);
if (!target || !/^https?:\/\//i.test(target)) {
    console.error('usage: peek <http(s) url> [out-dir]');
    process.exit(2);
}
const outDir = path.resolve(outArg || 'preview-shots');

async function get(url, cap) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT);
    try {
        const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow', signal: ctl.signal });
        const chunks = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.length;
            if (size > cap) break;
            chunks.push(chunk);
        }
        return { res, body: Buffer.concat(chunks), url: res.url || url };
    } finally {
        clearTimeout(timer);
    }
}

// Decodes the five entities an attribute is written with, and numeric ones.
function unescape(s) {
    return s
        .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
        .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}
const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Every <meta> and <link> in the <head>, as attribute maps. Read as text with
// a small tokenizer: the page is never run.
function tags(html, name) {
    const head = html.split(/<\/head>/i)[0];
    const out = [];
    // A ">" inside a quoted value does not end the tag.
    for (const m of head.matchAll(new RegExp(`<${name}\\b((?:[^>"']|"[^"]*"|'[^']*')*)>`, 'gi'))) {
        const attrs = {};
        for (const a of m[1].matchAll(/([a-zA-Z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
            attrs[a[1].toLowerCase()] = unescape(a[2] ?? a[3] ?? a[4] ?? '');
        }
        out.push(attrs);
    }
    return out;
}

function absolute(href, base) {
    try {
        const u = new URL(href, base);
        return /^https?:$/.test(u.protocol) ? u.href : null;
    } catch {
        return null;
    }
}

async function picture(url) {
    if (!url) return null;
    try {
        const { res, body } = await get(url, MAX_IMAGE);
        const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!res.ok || !/^image\/(png|jpeg|gif|webp|x-icon|vnd\.microsoft\.icon)$/.test(type) || body.length === 0) {
            return { url, error: `${res.status} ${type || 'no type'}` };
        }
        return { url, type, bytes: body.length, data: `data:${type};base64,${body.toString('base64')}` };
    } catch (e) {
        return { url, error: e.name === 'AbortError' ? 'timed out' : e.message };
    }
}

const { res, body, url: pageURL } = await get(target, MAX_HTML).catch((e) => {
    console.error(`cannot read ${target}: ${e.message}`);
    process.exit(1);
});
if (!res.ok) {
    console.error(`${target}: ${res.status}`);
    process.exit(1);
}
const html = body.toString('utf8');
const metas = tags(html, 'meta');
const links = tags(html, 'link');
const meta = (key) => {
    const m = metas.find((t) => (t.property || t.name || '').toLowerCase() === key);
    return m ? m.content ?? '' : undefined;
};
const titleTag = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1];

const warnings = [];
const title = (meta('og:title') ?? meta('twitter:title') ?? (titleTag && unescape(titleTag)) ?? '').trim();
if (!meta('og:title')) warnings.push('no og:title' + (title ? `; Messages falls back to "${title}"` : ''));
const domain = new URL(meta('og:url') ? absolute(meta('og:url'), pageURL) || pageURL : pageURL).hostname.replace(/^www\./, '');
const imageRaw = meta('og:image') ?? meta('twitter:image');
if (!imageRaw) warnings.push('no og:image: Messages draws the small card');
else if (!/^https?:\/\//i.test(imageRaw)) warnings.push(`og:image "${imageRaw}" is not an absolute address`);
else if (/^http:/i.test(imageRaw) && /^https:/i.test(pageURL)) warnings.push('og:image is http on an https page');
for (const k of ['og:description', 'og:image:alt', 'twitter:card']) if (!meta(k)) warnings.push(`no ${k}`);

// The icon, in the order Messages looks for one.
const rels = (want) => links.filter((l) => (l.rel || '').toLowerCase().split(/\s+/).includes(want) && l.href);
const largest = (ls) => ls.sort((a, b) => parseInt(b.sizes || '0', 10) - parseInt(a.sizes || '0', 10))[0];
const iconCandidates = [
    largest(rels('apple-touch-icon')), largest(rels('apple-touch-icon-precomposed')), largest(rels('icon')),
].filter(Boolean).map((l) => absolute(l.href, pageURL)).concat([absolute('/apple-touch-icon.png', pageURL), absolute('/favicon.ico', pageURL)]);
let icon = null;
for (const c of iconCandidates.filter(Boolean)) {
    icon = await picture(c);
    if (icon && !icon.error) break;
}
if (!icon || icon.error) {
    warnings.push('no icon answers: the small card draws a blank compass');
    icon = null;
}
const image = imageRaw ? await picture(absolute(imageRaw, pageURL)) : null;
if (image?.error) warnings.push(`og:image ${image.url}: ${image.error}`);

const sizes = {};
const browser = await webkit.launch();
try {
    // The pictures' real sizes, read in WebKit.
    const probe = await browser.newPage();
    for (const [k, p] of [['image', image], ['icon', icon]]) {
        if (!p || p.error) continue;
        sizes[k] = await probe.evaluate((src) => new Promise((ok) => {
            const im = new Image();
            im.onload = () => ok([im.naturalWidth, im.naturalHeight]);
            im.onerror = () => ok(null);
            im.src = src;
        }), p.data);
    }
    await probe.close();
    if (sizes.image) {
        const [w, h] = sizes.image;
        if (w < 600) warnings.push(`og:image is ${w} wide: under 600 Messages draws the small card`);
        if (Math.abs(w / h - 1.91) > 0.15) warnings.push(`og:image is ${w} × ${h}, not near 1.91:1: Messages crops it`);
        const [mw, mh] = [meta('og:image:width'), meta('og:image:height')];
        if (mw && mh && (+mw !== w || +mh !== h)) warnings.push(`og:image:width/height say ${mw} × ${mh}, the picture is ${w} × ${h}`);
    }
    if (sizes.icon && sizes.icon[0] < 120) warnings.push(`the icon is ${sizes.icon[0]} wide: blurry beside a small card`);

    fs.mkdirSync(outDir, { recursive: true });
    const largeImage = image && !image.error && sizes.image && sizes.image[0] >= 600 ? image.data : null;
    for (const scheme of ['light', 'dark']) {
        for (const kind of ['large', 'small']) {
            const page = await browser.newPage({ viewport: { width: 393, height: 520 }, deviceScaleFactor: 3, colorScheme: scheme });
            await page.setContent(card({ kind, scheme, title, domain, image: largeImage, icon: icon?.data }), { waitUntil: 'load' });
            const file = path.join(outDir, `${kind}-${scheme}.png`);
            await page.locator('.screen').screenshot({ path: file });
            await page.close();
            console.log(`${file}`);
        }
    }
} finally {
    await browser.close();
}

console.log(`\n${pageURL}`);
console.log(`  title   ${title || '(none)'}`);
console.log(`  domain  ${domain}`);
console.log(`  image   ${image ? (image.error ? `${image.url} (${image.error})` : `${image.url} ${sizes.image?.join(' × ') ?? '?'}`) : '(none)'}`);
console.log(`  icon    ${icon ? `${icon.url} ${sizes.icon?.join(' × ') ?? '?'}` : '(none)'}`);
console.log(warnings.length ? `\n${warnings.map((w) => `  ! ${w}`).join('\n')}` : '\n  nothing off');

// The card as Messages draws it in a sent bubble: the conversation's ground,
// a 260-point bubble on the right with 18-point corners; large, the picture
// on top at 1.91:1 over a grey footer with the title (semibold, two lines at
// most) and the domain; small, the title and domain beside a 52-point icon.
function card({ kind, scheme, title, domain, image, icon }) {
    const dark = scheme === 'dark';
    const c = dark
        ? { ground: '#000000', foot: '#262629', title: '#ffffff', domain: '#98989f', blank: '#3a3a3c' }
        : { ground: '#ffffff', foot: '#e9e9eb', title: '#000000', domain: '#6c6c70', blank: '#d1d1d6' };
    const big = kind === 'large' && image;
    const thumb = icon ? `<img class="icon" src="${icon}" alt="">` : `<div class="icon blank">&#x1F9ED;</div>`;
    return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<style>
html, body { margin: 0; background: ${c.ground}; }
.screen { width: 393px; padding: 18px 16px 18px 0; box-sizing: border-box; display: flex; flex-direction: column; align-items: flex-end; gap: 6px;
  font-family: -apple-system, "SF Pro Text", system-ui, sans-serif; background: ${c.ground}; }
.bubble { width: 260px; border-radius: 18px; overflow: hidden; background: ${c.foot}; }
.pic { display: block; width: 260px; height: ${Math.round(260 / 1.91)}px; object-fit: cover; }
.foot { padding: 9px 12px 10px; }
.row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; }
.row .words { flex: 1; min-width: 0; }
.title { font-size: 15px; line-height: 19px; font-weight: 600; color: ${c.title}; letter-spacing: -0.2px;
  display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; word-break: break-word; }
.domain { margin-top: 2px; font-size: 13px; line-height: 16px; color: ${c.domain}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.icon { width: 52px; height: 52px; border-radius: 11px; flex: none; object-fit: cover; }
.blank { background: ${c.blank}; display: flex; align-items: center; justify-content: center; font-size: 24px; }
.meta { font-size: 11px; color: ${c.domain}; padding-right: 4px; }
</style></head><body><div class="screen">
<div class="bubble">${big
        ? `<img class="pic" src="${image}" alt=""><div class="foot"><div class="title">${escape(title)}</div><div class="domain">${escape(domain)}</div></div>`
        : `<div class="row"><div class="words"><div class="title">${escape(title)}</div><div class="domain">${escape(domain)}</div></div>${thumb}</div>`}</div>
<div class="meta">Delivered</div>
</div></body></html>`;
}

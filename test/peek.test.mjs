// node --test — peek against pages served here, on 127.0.0.1, with no
// network: a good page gives four PNGs and nothing off; a hostile one
// (markup in its title, a script, an image that is not one) is drawn as
// words, runs nothing and says what is off; a page that is not there exits 1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const tool = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../peek.mjs');

// A PNG of w × h, drawn here so the tests carry no picture of their own:
// two colours in diagonal bands.
function png(w, h) {
    const crcTable = Array.from({ length: 256 }, (_, n) => {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        return c >>> 0;
    });
    const crc = (buf) => {
        let c = 0xffffffff;
        for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
        return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type, data) => {
        const len = Buffer.alloc(4);
        len.writeUInt32BE(data.length);
        const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
        const sum = Buffer.alloc(4);
        sum.writeUInt32BE(crc(body));
        return Buffer.concat([len, body, sum]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // RGB
    const raw = Buffer.alloc((w * 3 + 1) * h);
    for (let y = 0; y < h; y++) {
        const row = y * (w * 3 + 1);
        for (let x = 0; x < w; x++) {
            const band = Math.floor((x + y) / 40) % 2;
            raw.set(band ? [214, 64, 105] : [250, 236, 220], row + 1 + x * 3);
        }
    }
    return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', zlib.deflateSync(raw)),
        chunk('IEND', Buffer.alloc(0)),
    ]);
}

function serve(pages) {
    return new Promise((ok) => {
        const s = http.createServer((req, res) => {
            const p = pages[req.url];
            if (!p) { res.writeHead(404); return res.end(); }
            res.writeHead(200, { 'Content-Type': p.type });
            res.end(p.body);
        }).listen(0, '127.0.0.1', () => ok(s));
    });
}

function run(url, out) {
    return new Promise((ok) => execFile('node', [tool, url, out], { timeout: 90000 }, (err, stdout, stderr) => ok({ code: err ? err.code : 0, stdout, stderr })));
}

test('a good page: four cards, nothing off', async () => {
    // The page names its picture by an absolute address, so it is written
    // once the port is known.
    const pages = { '/og.png': { type: 'image/png', body: png(1200, 630) }, '/apple-touch-icon.png': { type: 'image/png', body: png(180, 180) } };
    const s = await serve(pages);
    const port = s.address().port;
    pages['/'] = { type: 'text/html', body: `<html><head><title>T</title>
<meta property="og:title" content="An Example Page"><meta property="og:description" content="d">
<meta property="og:image" content="http://127.0.0.1:${port}/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta property="og:image:alt" content="a"><meta name="twitter:card" content="summary_large_image">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"></head><body></body></html>` };
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'peek-'));
    const r = await run(`http://127.0.0.1:${port}/`, out);
    s.close();
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /title {3}An Example Page/);
    assert.match(r.stdout, /image {3}http:\/\/127\.0\.0\.1:\d+\/og\.png 1200 × 630/);
    assert.match(r.stdout, /icon {4}http:\/\/127\.0\.0\.1:\d+\/apple-touch-icon\.png 180 × 180/);
    assert.match(r.stdout, /nothing off/);
    for (const f of ['large-light', 'large-dark', 'small-light', 'small-dark']) {
        const file = path.join(out, f + '.png');
        assert.ok(fs.statSync(file).size > 5000, f);
        // 393 points at 3×: the shot is 1179 pixels wide.
        assert.equal(fs.readFileSync(file).readUInt32BE(16), 1179, f);
    }
});

test('a hostile page is drawn as words and says what is off', async () => {
    const s = await serve({
        '/': { type: 'text/html', body: `<html><head>
<meta property="og:title" content="&lt;img src=x onerror=alert(1)&gt;&quot;<b>bold</b>">
<meta property="og:image" content="/not-an-image"><script>document.title='ran'</script>
<link rel="icon" href="javascript:alert(1)"></head></html>` },
        '/not-an-image': { type: 'text/html', body: '<script>alert(1)</script>' },
    });
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'peek-'));
    const r = await run(`http://127.0.0.1:${s.address().port}/`, out);
    s.close();
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, /title {3}<img src=x onerror=alert\(1\)>"<b>bold<\/b>/);
    assert.match(r.stdout, /is not an absolute address/);
    assert.match(r.stdout, /not-an-image: 200 text\/html/);
    assert.match(r.stdout, /no icon answers/);
    assert.ok(fs.existsSync(path.join(out, 'small-dark.png')));
});

test('a page that is not there exits 1', async () => {
    const s = await serve({});
    const r = await run(`http://127.0.0.1:${s.address().port}/`, fs.mkdtempSync(path.join(os.tmpdir(), 'peek-')));
    s.close();
    assert.equal(r.code, 1);
});

test('no address, or one that is not http(s), is a usage error', async () => {
    for (const args of [[], ['ftp://example.test/']]) {
        const r = await new Promise((ok) => execFile('node', [tool, ...args], (err, stdout, stderr) => ok({ code: err ? err.code : 0, stderr })));
        assert.equal(r.code, 2);
        assert.match(r.stderr, /usage: peek/);
    }
});

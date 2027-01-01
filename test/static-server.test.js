const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

function request(method, url, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () =>
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        })
      );
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function listen(server) {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

test('desktop static server supports ranges, HEAD, 404/405, and Studio token proxy', async () => {
  const publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'studious-static-'));
  const payload = '0123456789abcdef'.repeat(100); // 1600 bytes
  fs.writeFileSync(path.join(publicDir, 'index.html'), payload);
  fs.mkdirSync(path.join(publicDir, 'icons'));

  const upstreamRequests = [];
  const upstream = http.createServer((req, res) => {
    upstreamRequests.push({ url: req.url, headers: req.headers });
    if (req.url === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', studio: true }));
      return;
    }
    if (req.url.startsWith('/api/studio/')) {
      if (req.headers['x-studio-token'] !== 'test-studio-token') {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'forbidden' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not mocked' }));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));

  // static-server reads the upstream URL/token when the module is loaded.
  process.env.STUDIO_API_URL = `http://127.0.0.1:${upstream.address().port}`;
  process.env.STUDIO_API_TOKEN = 'test-studio-token';
  const { createStaticServer } = require('../desktop/static-server');

  const server = createStaticServer(publicDir, 'http://127.0.0.1:0');
  const base = await listen(server);

  try {
    const full = await request('GET', `${base}/index.html`);
    assert.equal(full.status, 200);
    assert.equal(full.headers['accept-ranges'], 'bytes');
    assert.equal(full.body.toString(), payload);

    const range = await request('GET', `${base}/index.html`, { Range: 'bytes=0-99' });
    assert.equal(range.status, 206);
    assert.equal(range.headers['content-range'], `bytes 0-99/${payload.length}`);
    assert.equal(range.headers['content-length'], '100');
    assert.equal(range.body.toString(), payload.slice(0, 100));

    const suffix = await request('GET', `${base}/index.html`, { Range: 'bytes=-16' });
    assert.equal(suffix.status, 206);
    assert.equal(suffix.body.toString(), payload.slice(-16));

    const reversed = await request('GET', `${base}/index.html`, { Range: 'bytes=500-499' });
    assert.equal(reversed.status, 416);
    assert.equal(reversed.headers['content-range'], `bytes */${payload.length}`);

    const unsatisfiable = await request('GET', `${base}/index.html`, {
      Range: 'bytes=999999999-',
    });
    assert.equal(unsatisfiable.status, 416);

    const head = await request('HEAD', `${base}/index.html`, { Range: 'bytes=0-99' });
    assert.equal(head.status, 206);
    assert.equal(head.headers['content-length'], '100');
    assert.equal(head.body.length, 0);

    const missing = await request('GET', `${base}/missing.txt`);
    assert.equal(missing.status, 404);

    const directory = await request('GET', `${base}/icons/`);
    assert.equal(directory.status, 404);

    const post = await request('POST', `${base}/index.html`);
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, 'GET, HEAD');

    const health = await request('GET', `${base}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), { status: 'ok', studio: true });

    const studio = await request('GET', `${base}/api/studio/sessions`);
    assert.equal(studio.status, 200);
    assert.deepEqual(JSON.parse(studio.body), { ok: true });
    const forwarded = upstreamRequests.find((item) => item.url === '/api/studio/sessions');
    assert.ok(forwarded, 'upstream did not receive /api/studio/sessions');
    assert.equal(forwarded.headers['x-studio-token'], 'test-studio-token');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(publicDir, { recursive: true, force: true });
  }
});
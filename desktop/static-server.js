const http = require('http');
const fs = require('fs');
const path = require('path');

// The desktop shell is static. When a Studious API server (node server.js) is
// running on 127.0.0.1:3000, proxy /api/health and /api/studio/* to it so the
// Studio UI works inside the desktop app without bundling Node/Express there.
const API_URL = process.env.STUDIO_API_URL || 'http://127.0.0.1:3000';
const API_TOKEN = process.env.STUDIO_API_TOKEN || '';

function proxyApi(req, res) {
  const target = new URL(req.url, API_URL);
  const headers = { ...req.headers, host: target.host };
  if (API_TOKEN) headers['x-studio-token'] = API_TOKEN;
  delete headers.connection;

  const proxy = http.request(
    target,
    { method: req.method, headers },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    }
  );

  proxy.on('error', () => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      error: `Studio API server is not reachable at ${API_URL}. Start "node server.js" in the project and reload.`,
    }));
  });

  req.pipe(proxy);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.aac': 'audio/aac',
  '.mp3': 'audio/mpeg',
};

function parseByteRange(rangeHeader, size) {
  const match = /^bytes=(.+)$/i.exec(String(rangeHeader || '').trim());
  if (!match) return null;

  const first = match[1].split(',')[0].trim();
  const parts = first.split('-');
  if (parts.length !== 2) return null;

  let start = parts[0] === '' ? null : Number(parts[0]);
  let end = parts[1] === '' ? null : Number(parts[1]);
  if (
    (start === null && end === null) ||
    (start !== null && !Number.isFinite(start)) ||
    (end !== null && !Number.isFinite(end))
  ) {
    return null;
  }
  if (size <= 0) return { invalid: true };

  if (start === null) {
    if (end <= 0) return { invalid: true };
    start = Math.max(0, size - end);
    end = size - 1;
  } else if (end === null) {
    end = size - 1;
  } else if (end < start) {
    return { invalid: true };
  }

  if (start >= size) return { invalid: true };
  start = Math.max(0, Math.min(start, size - 1));
  end = Math.max(start, Math.min(end, size - 1));
  if (start > end) return { invalid: true };
  return { start, end };
}

function sendFile(req, res, filePath, contentType, cacheControl) {
  fs.stat(filePath, (statError, stats) => {
    if (statError) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    if (stats.isDirectory()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end();
      return;
    }

    const baseHeaders = {
      'Content-Type': contentType,
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
    };
    const range = req.headers.range ? parseByteRange(req.headers.range, stats.size) : null;

    if (range && range.invalid) {
      res.writeHead(416, {
        ...baseHeaders,
        'Content-Range': `bytes */${stats.size}`,
        'Content-Length': '0',
      });
      res.end();
      return;
    }

    if (range) {
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${range.start}-${range.end}/${stats.size}`,
        'Content-Length': String(range.end - range.start + 1),
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath, { start: range.start, end: range.end })
        .on('error', () => res.destroy())
        .pipe(res);
      return;
    }

    res.writeHead(200, { ...baseHeaders, 'Content-Length': String(stats.size) });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  });
}

function createStaticServer(publicDir, baseOrigin) {
  return http.createServer((req, res) => {
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, baseOrigin).pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad request');
      return;
    }

    if (pathname === '/') pathname = '/index.html';

    if (pathname === '/api/health' || pathname.startsWith('/api/studio/')) {
      proxyApi(req, res);
      return;
    }

    const filePath = path.resolve(publicDir, `.${pathname}`);
    if (filePath !== publicDir && !filePath.startsWith(publicDir + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const isHtml = ext === '.html' || pathname === '/index.html';
    const cacheControl =
      isHtml || pathname.endsWith('/sw.js')
        ? 'no-store'
        : 'public, max-age=0, must-revalidate';

    sendFile(
      req,
      res,
      filePath,
      MIME[ext] || 'application/octet-stream',
      cacheControl
    );
  });
}

module.exports = { createStaticServer };
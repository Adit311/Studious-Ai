const http = require('http');
const fs = require('fs');
const path = require('path');

// The desktop shell is static. When a Studious API server (node server.js) is
// running on 127.0.0.1:3000, proxy /api/health and /api/studio/* to it so the
// Studio UI works inside the desktop app without bundling Node/Express there.
const API_URL = process.env.STUDIO_API_URL || 'http://127.0.0.1:3000';

function proxyApi(req, res) {
  const target = new URL(req.url, API_URL);
  const headers = { ...req.headers, host: target.host };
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

    fs.readFile(filePath, (error, data) => {
      if (error) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      const isHtml = ext === '.html' || pathname === '/index.html';
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': isHtml || pathname.endsWith('/sw.js')
          ? 'no-store'
          : 'public, max-age=0, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    });
  });
}

module.exports = { createStaticServer };
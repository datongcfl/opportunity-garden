const http = require('http');
const fs = require('fs');
const path = require('path');

const DEFAULT_STATIC_DIR = path.join(__dirname, 'static');
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
};

function argVal(name) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
}

function isLoopbackHost(rawHost) {
  const s = String(rawHost || '').trim().toLowerCase();
  if (!s || /\s|\//.test(s)) return false;
  if (s.startsWith('[')) {
    const end = s.indexOf(']');
    if (end < 0) return false;
    const rest = s.slice(end + 1);
    if (rest && !/^:\d{1,5}$/.test(rest)) return false;
    return s.slice(0, end + 1) === '[::1]';
  }
  const idx = s.lastIndexOf(':');
  const hostPart = idx >= 0 && /^\d{1,5}$/.test(s.slice(idx + 1)) ? s.slice(0, idx) : s;
  return LOOPBACK_HOSTS.has(hostPart);
}

function sendJson(res, code, payload) {
  const buf = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(buf);
}

function serveStatic(res, staticDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch (_) {
    sendJson(res, 400, { error: 'URL 编码非法' });
    return true;
  }
  const relRaw = decoded.replace(/^\/+/, '');
  if (relRaw.includes('\0')) {
    sendJson(res, 400, { error: '请求路径非法' });
    return true;
  }
  const abs = path.resolve(staticDir, relRaw || 'index.html');
  const rootWithSep = staticDir.endsWith(path.sep) ? staticDir : staticDir + path.sep;
  if (abs !== staticDir && !abs.startsWith(rootWithSep)) {
    sendJson(res, 403, { error: 'forbidden' });
    return true;
  }
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return false;
  const ct = MIME_TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': ct, 'Cache-Control': 'no-cache' });
  fs.createReadStream(abs).pipe(res);
  return true;
}

function createApp(options = {}) {
  const staticDir = path.resolve(options.staticDir || DEFAULT_STATIC_DIR);
  const allowPublic = !!options.allowPublic;

  const server = http.createServer((req, res) => {
    const rawHost = typeof req.headers.host === 'string' ? req.headers.host : '';
    if (!allowPublic && rawHost && !isLoopbackHost(rawHost)) {
      sendJson(res, 403, { error: '拒绝非本地 Host 访问' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }
    let url;
    try {
      url = new URL(req.url || '/', 'http://localhost');
    } catch (_) {
      sendJson(res, 400, { error: '请求地址非法' });
      return;
    }
    if (serveStatic(res, staticDir, url.pathname)) return;
    sendJson(res, 404, { error: 'not found' });
  });

  return { server, staticDir };
}

if (require.main === module) {
  const port = parseInt(argVal('port') || process.env.PORT || '7200', 10);
  const host = argVal('host') || process.env.HOST || '127.0.0.1';
  const allowPublic = process.argv.includes('--unsafe-public') || process.env.ALLOW_PUBLIC === '1';
  if (!allowPublic && !isLoopbackHost(host)) {
    console.error(`安全拦截：默认禁止监听非本地地址 ${host}。如需开放请传入 --unsafe-public 或 ALLOW_PUBLIC=1。`);
    process.exit(1);
  }
  const app = createApp({ allowPublic });
  app.server.listen(port, host, () => {
    console.log(`Opportunity Garden · 双雷达生命树剧场已启动: http://${host}:${port}`);
  });
}

module.exports = { createApp, serveStatic, isLoopbackHost };

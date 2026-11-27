const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { createApp, serveStatic } = require('../src/server');

async function startServer() {
  const app = createApp();
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const { port } = app.server.address();
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => app.server.close(resolve)),
  };
}

test('standalone garden assets load cleanly with zero external CDN links', async () => {
  const srv = await startServer();
  try {
    for (const p of ['/', '/index.html', '/garden-app.js', '/demo-data.js']) {
      const res = await fetch(`${srv.baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
      const body = await res.text();
      assert.equal(/https?:\/\/(cdn\.|unpkg\.|cdnjs\.)/i.test(body), false, `Unexpected CDN link in ${p}`);
    }
  } finally {
    await srv.close();
  }
});

test('local Host guard and static path containment reject invalid requests', async () => {
  const srv = await startServer();
  try {
    const sendRaw = (payload) => new Promise((resolve, reject) => {
      const sock = net.connect(srv.port, '127.0.0.1', () => sock.end(payload));
      let raw = '';
      sock.on('data', c => { raw += c.toString('utf8'); });
      sock.on('end', () => {
        const m = raw.match(/^HTTP\/\d\.\d\s+(\d{3})/m);
        resolve(m ? parseInt(m[1], 10) : 0);
      });
      sock.on('error', reject);
    });

    const badHost = await sendRaw('GET / HTTP/1.1\r\nHost: evil.example:7200\r\nConnection: close\r\n\r\n');
    assert.equal(badHost, 403);

    const postRes = await fetch(`${srv.baseUrl}/`, { method: 'POST' });
    assert.equal(postRes.status, 405);

    let directStatus = 0;
    serveStatic(
      { writeHead(code) { directStatus = code; }, end() {} },
      path.join(__dirname, '..', 'src', 'static'),
      '/../../package.json'
    );
    assert.equal(directStatus, 403);
  } finally {
    await srv.close();
  }
});

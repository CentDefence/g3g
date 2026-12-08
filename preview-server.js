// Local-only preview adapter. Production uses the Vercel functions in /api.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const root = path.join(__dirname, 'public');
const password = process.env.PREVIEW_ADMIN_PASSWORD || 'preview-only';
const hashes = ['grades', 'topics', 'news', 'meta', 'homework', 'lessons', 'vocab', 'events', 'library', 'history'];
const store = Object.fromEntries(hashes.map(h => [h, new Map()]));
const attempts = new Map(); let revision = 0;
function send(res, status, value, headers = {}) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }); res.end(JSON.stringify(value)); }
function body(req) { return new Promise((resolve, reject) => { let raw = ''; req.on('data', c => { raw += c; if (raw.length > 1700000) { reject(new Error('request too large')); req.destroy(); } }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { reject(new Error('bad json')); } }); req.on('error', reject); }); }
function ip(req) { return req.socket.remoteAddress || 'local'; }
function attempt(ip) { const now = Date.now(), prev = attempts.get(ip) || { count: 0, start: now }; if (now - prev.start > 900000) { prev.count = 0; prev.start = now; } prev.count++; attempts.set(ip, prev); return prev.count; }
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/api/login' && req.method === 'POST') {
    const a = attempts.get(ip(req));
    if (a?.count >= 10 && Date.now() - a.start < 900000) return send(res, 429, { error: 'too many attempts' }, { 'Retry-After': '900' });
    try { const data = await body(req); if (data.password === password) { attempts.delete(ip(req)); return send(res, 200, { ok: true }); } const n = attempt(ip(req)); return send(res, n >= 10 ? 429 : 401, { error: 'unauthorized' }, n >= 10 ? { 'Retry-After': '900' } : {}); } catch { return send(res, 400, { error: 'bad request' }); }
  }
  if (url.pathname === '/api/state' && req.method === 'GET') {
    const rev = Number(url.searchParams.get('rev') || 0); if (rev === revision) return send(res, 200, { same: true, rev });
    return send(res, 200, Object.fromEntries([['rev', revision], ...hashes.map(h => [h, Object.fromEntries(store[h])])]));
  }
  if (url.pathname === '/api/state' && req.method === 'POST') {
    if (req.headers['x-admin'] !== password) { const n = attempt(ip(req)); return send(res, n >= 10 ? 429 : 401, { error: 'unauthorized' }); }
    try { const { op, h, f, v } = await body(req); if (!hashes.includes(h) || typeof f !== 'string' || f.length > 200) return send(res, 400, { error: 'bad request' }); if (op === 'set' && typeof v === 'string' && v.length <= 1500000) store[h].set(f, v); else if (op === 'del') store[h].delete(f); else return send(res, 400, { error: 'bad value' }); revision++; return send(res, 200, { ok: true, rev: revision }); } catch { return send(res, 400, { error: 'bad request' }); }
  }
  if (url.pathname === '/api/vocab' && req.method === 'POST') {
    const count = attempt('vocab:' + ip(req)); if (count > 60) return send(res, 429, { error: 'too many changes' });
    try { const { op, id, item } = await body(req); if (!/^\d{1,16}$/.test(String(id))) return send(res, 400, { error: 'bad id' }); if (op === 'set' && item && String(item.id) === String(id)) store.vocab.set(String(id), JSON.stringify(item)); else if (op === 'del') store.vocab.delete(String(id)); else return send(res, 400, { error: 'bad item' }); revision++; return send(res, 200, { ok: true, rev: revision }); } catch { return send(res, 400, { error: 'bad request' }); }
  }
  if (url.pathname === '/api/homework' && req.method === 'POST') {
    const count = attempt('homework:' + ip(req)); if (count > 30) return send(res, 429, { error: 'too many submissions' });
    try {
      const { id, text, file } = await body(req), taskId = String(id || ''), raw = store.homework.get(taskId);
      if (!/^\d{1,16}$/.test(taskId) || typeof text !== 'string' || text.length > 4000 || (!text.trim() && !file)) return send(res, 400, { error: 'bad submission' });
      if (file && (typeof file.name !== 'string' || file.name.length > 120 || typeof file.data !== 'string' || file.data.length > 1300000 || +file.size > 900 * 1024)) return send(res, 400, { error: 'bad file' });
      if (!raw) return send(res, 404, { error: 'task not found' });
      const task = JSON.parse(raw); task.completed = true; task.answerText = text.trim(); task.answerFile = file || null; task.submittedAt = Date.now();
      store.homework.set(taskId, JSON.stringify(task)); revision++; return send(res, 200, { ok: true, rev: revision });
    } catch { return send(res, 400, { error: 'bad request' }); }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
  const pathname = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const file = path.resolve(root, '.' + pathname);
  if (!file.startsWith(root + path.sep) && file !== path.join(root, 'index.html')) return res.writeHead(403).end();
  if (fs.existsSync(file) && fs.statSync(file).isDirectory() && !url.pathname.endsWith('/')) { res.writeHead(301, { Location: url.pathname + '/' }); return res.end(); }
  const target = file.endsWith(path.sep) ? path.join(file, 'index.html') : file;
  fs.readFile(target, (err, data) => { if (err) return res.writeHead(404).end('Not found'); const ext = path.extname(target); const type = ({ '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon' })[ext] || 'application/octet-stream'; res.writeHead(200, { 'Content-Type': type }); res.end(data); });
});
server.listen(Number(process.env.PORT || 4173), '127.0.0.1', () => console.log(`Local preview: http://127.0.0.1:${server.address().port} (teacher password: ${password})`));

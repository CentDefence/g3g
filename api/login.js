// Перевірка пароля вчителя (пароль лежить лише у змінній середовища ADMIN_PASSWORD).
const crypto = require('crypto');
const rateLimit = require('./_rate-limit');
const PASS = process.env.ADMIN_PASSWORD || '';
const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  if (!PASS) return res.status(500).json({ error: 'ADMIN_PASSWORD не задано' });
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  try {
    if (await rateLimit.blocked(ip)) { res.setHeader('Retry-After', '900'); return res.status(429).json({ error: 'too many attempts' }); }
    const pw = (req.body && req.body.password) || '';
    if (same(pw, PASS)) { await rateLimit.clear(ip); return res.status(200).json({ ok: true }); }
    const count = await rateLimit.fail(ip);
    if (count >= 10) { res.setHeader('Retry-After', '900'); return res.status(429).json({ error: 'too many attempts' }); }
    return res.status(401).json({ error: 'unauthorized' });
  } catch (e) { return res.status(503).json({ error: String(e.message || e) }); }
};

// Student submissions may update only the response fields of an existing task.
const rateLimit = require('./_rate-limit');
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
async function pipe(cmds) {
  const r = await fetch(URL_ + '/pipeline', { method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
  if (!r.ok) throw new Error('Redis ' + r.status);
  const out = await r.json();
  if (out.some(x => x.error)) throw new Error('Redis write failed');
  return out.map(x => x.result);
}
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method not allowed' }); }
  if (!URL_ || !TOKEN) return res.status(500).json({ error: 'Redis не підключено' });
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  try {
    if (!await rateLimit.allow(ip, 'homework-submit', 30, 3600)) return res.status(429).json({ error: 'too many submissions' });
    const { id, text, file } = req.body || {};
    const taskId = String(id || '');
    if (!/^\d{1,16}$/.test(taskId) || typeof text !== 'string' || text.length > 4000) return res.status(400).json({ error: 'bad submission' });
    if (!text.trim() && !file) return res.status(400).json({ error: 'empty submission' });
    if (file && (typeof file.name !== 'string' || file.name.length > 120 || typeof file.type !== 'string' || file.type.length > 100 || typeof file.data !== 'string' || !/^data:[^;,]+;base64,/.test(file.data) || file.data.length > 1300000 || +file.size > 900 * 1024)) return res.status(400).json({ error: 'bad file' });
    const [raw] = await pipe([['HGET', 'eiu:homework', taskId]]);
    if (!raw) return res.status(404).json({ error: 'task not found' });
    const task = JSON.parse(raw);
    task.completed = true;
    task.answerText = text.trim();
    task.answerFile = file || null;
    task.submittedAt = Date.now();
    const [, rev] = await pipe([['HSET', 'eiu:homework', taskId, JSON.stringify(task)], ['INCR', 'eiu:rev']]);
    return res.status(200).json({ ok: true, rev });
  } catch (e) { return res.status(503).json({ error: String(e.message || e) }); }
};

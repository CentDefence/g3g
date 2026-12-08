// Shared Redis-backed limit for teacher sign-in and protected writes.
const crypto = require('crypto');
const URL_ = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
async function run(cmd) {
  if (!URL_ || !TOKEN) throw new Error('Redis не підключено');
  const r = await fetch(URL_ + '/pipeline', {
    method: 'POST', headers: { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' },
    body: JSON.stringify([cmd]),
  });
  if (!r.ok) throw new Error('Redis ' + r.status);
  const [item] = await r.json();
  if (item.error) throw new Error(item.error);
  return item.result;
}
function key(ip) {
  const address = String(ip).split(',')[0].trim().slice(0, 100);
  return 'eiu:login:attempts:' + crypto.createHash('sha256').update(address).digest('hex');
}
module.exports = {
  async allow(ip, area, limit, seconds) {
    const k = 'eiu:rate:' + area + ':' + crypto.createHash('sha256').update(String(ip).split(',')[0].trim().slice(0, 100)).digest('hex');
    const count = +(await run(['INCR', k]));
    if (count === 1) await run(['EXPIRE', k, seconds]);
    return count <= limit;
  },
  async blocked(ip) { return +(await run(['GET', key(ip)]) || 0) >= 10; },
  async fail(ip) {
    const k = key(ip);
    const count = +(await run(['INCR', k]));
    if (count === 1) await run(['EXPIRE', k, 900]);
    return count;
  },
  async clear(ip) { await run(['DEL', key(ip)]); },
};

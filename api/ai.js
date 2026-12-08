// AI-помічник для тестів: проксі до Gemini. Ключ лежить лише у змінній середовища GEMINI_API_KEY (у коді сайту його немає).
const rateLimit = require('./_rate-limit');
const KEY = process.env.GEMINI_API_KEY || '';
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash';
const FALLBACK = 'gemini-3.5-flash-lite';
const MIME = /^(image\/(png|jpeg|webp|heic|heif)|application\/pdf)$/;
const SYSTEM = [
  'Ти — дружній AI-репетитор англійської мови для українських школярів. Рівні A1–C1.',
  'Пояснюй українською, а приклади, слова й фрази давай англійською з перекладом.',
  'Відповідай чітко й коротко, без води. Якщо учень пише помилки англійською — м’яко виправ і поясни правило.',
  'Для тестів давай нумеровані питання з варіантами A–D, а правильні відповіді з поясненнями — в кінці.',
  'Форматування: лише звичайний текст; **жирним** виділяй лише ключові слова; списки роби рядками з «•». Без заголовків #, без таблиць.',
].join(' ');
const VOICE = ' Режим голосової розмови: відповідай природно, як у живій розмові, 1–3 короткі речення, без списків, без символів форматування, без емодзі. Якщо учень говорить англійською — відповідай англійською й м’яко виправляй помилки.';

const mem = new Map();
function memAllow(ip, limit, ms) {
  const now = Date.now(), k = String(ip).split(',')[0].trim().slice(0, 100);
  const e = mem.get(k);
  if (!e || now - e.t > ms) { mem.set(k, { t: now, n: 1 }); return true; }
  return ++e.n <= limit;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method not allowed' }); }
  if (!KEY) return res.status(500).json({ error: 'GEMINI_API_KEY не задано' });
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown';
  try {
    let ok;
    try { ok = await rateLimit.allow(ip, 'ai', 60, 3600); } catch { ok = memAllow(ip, 60, 3600000); }
    if (!ok) return res.status(429).json({ error: 'Забагато запитів. Спробуйте за годину.' });

    const { messages, files, think, voice } = req.body || {};
    if (!Array.isArray(messages) || !messages.length || messages.length > 30) return res.status(400).json({ error: 'bad messages' });
    const contents = [];
    for (const m of messages) {
      if (!m || (m.role !== 'user' && m.role !== 'model') || typeof m.text !== 'string' || m.text.length > 30000) return res.status(400).json({ error: 'bad message' });
      if (!contents.length && m.role === 'model') continue;
      contents.push({ role: m.role, parts: [{ text: m.text || '…' }] });
    }
    if (!contents.length || contents[contents.length - 1].role !== 'user') return res.status(400).json({ error: 'bad messages' });

    if (files != null) {
      if (!Array.isArray(files) || files.length > 4) return res.status(400).json({ error: 'bad files' });
      let total = 0;
      for (const f of files) {
        if (!f || typeof f.mime !== 'string' || !MIME.test(f.mime) || typeof f.data !== 'string') return res.status(400).json({ error: 'Непідтримуваний тип файлу' });
        total += f.data.length;
        if (total > 4000000) return res.status(413).json({ error: 'Файли завеликі' });
        contents[contents.length - 1].parts.push({ inlineData: { mimeType: f.mime, data: f.data } });
      }
    }

    const body = (model) => {
      const generationConfig = { maxOutputTokens: voice ? 1500 : think ? 8000 : 4000 };
      if (/^gemini-3/.test(model)) generationConfig.thinkingConfig = { thinkingLevel: think ? 'high' : 'low' };
      else if (/2\.5/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: think ? 1024 : 0 };
      return JSON.stringify({ systemInstruction: { parts: [{ text: SYSTEM + (voice ? VOICE : '') }] }, contents, generationConfig });
    };
    const call = (model) => fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': KEY }, body: body(model),
    });
    let r = await call(MODEL);
    if (r.status === 404 && !process.env.GEMINI_MODEL) r = await call(FALLBACK);
    if (!r.ok) {
      try { console.error('Gemini error', r.status, (await r.text()).slice(0, 500)); } catch {}
      const msg = r.status === 429 ? 'AI зараз перевантажений, спробуйте за хвилину'
        : r.status === 404 ? 'AI-модель недоступна (404). Вкажіть актуальну модель у змінній GEMINI_MODEL'
        : (r.status === 400 || r.status === 403) ? 'Ключ AI не підходить або не має доступу (' + r.status + ')'
        : 'AI тимчасово недоступний (' + r.status + ')';
      return res.status(r.status === 429 ? 429 : 502).json({ error: msg });
    }
    const data = await r.json();
    const text = ((data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || []).map(p => p.text || '').join('').trim();
    if (!text) return res.status(502).json({ error: 'AI не зміг відповісти на це повідомлення' });
    return res.status(200).json({ text });
  } catch (e) { return res.status(503).json({ error: 'Помилка сервера' }); }
};

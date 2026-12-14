// CharTalk 서버: 앱(dist/index.html) 제공 + Anthropic Messages API 중계(서버 보관 키 사용).
// 의존성 없음. 환경변수는 server/.env (KEY=VALUE) 또는 프로세스 환경에서 읽는다.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, '..');

function loadEnv(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* .env 없음 */ }
}
loadEnv(path.join(DIR, '.env'));

const CFG = {
  port: Number(process.env.PORT || 8790),
  host: process.env.HOST || '127.0.0.1',
  apiKey: process.env.ANTHROPIC_API_KEY || '',
  upstream: (process.env.ANTHROPIC_UPSTREAM || 'https://api.anthropic.com').replace(/\/$/, ''),
  models: (process.env.ALLOWED_MODELS || 'claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5').split(',').map(s => s.trim()).filter(Boolean),
  defaultModel: process.env.DEFAULT_MODEL || 'claude-opus-5-5',
  maxTokens: Number(process.env.MAX_TOKENS_CAP || 2400),
  maxBodyBytes: Number(process.env.MAX_BODY_BYTES || 200_000),
  perMinute: Number(process.env.RATE_PER_MINUTE || 12),
  perDayIp: Number(process.env.RATE_PER_DAY_IP || 300),
  perDayAll: Number(process.env.RATE_PER_DAY_ALL || 3000),
  appFile: process.env.APP_FILE || path.join(ROOT, 'dist', 'index.html'),
};

// ---- 요청 제한 ----
const ipHits = new Map(); // ip -> {min:[ts], day, dayCount}
let global = { day: '', count: 0 };
const today = () => new Date().toISOString().slice(0, 10);
function rateCheck(ip) {
  const now = Date.now(), d = today();
  if (global.day !== d) global = { day: d, count: 0 };
  let h = ipHits.get(ip);
  if (!h || h.day !== d) { h = { min: [], day: d, dayCount: 0 }; ipHits.set(ip, h); }
  h.min = h.min.filter(t => now - t < 60_000);
  if (h.min.length >= CFG.perMinute) return '요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.';
  if (h.dayCount >= CFG.perDayIp) return '오늘 사용할 수 있는 대화량을 모두 썼어요. 내일 다시 이용해 주세요.';
  if (global.count >= CFG.perDayAll) return '오늘 서버 전체 대화량이 소진됐어요. 내일 다시 이용해 주세요.';
  h.min.push(now); h.dayCount++; global.count++;
  return null;
}
setInterval(() => { const d = today(); for (const [k, v] of ipHits) if (v.day !== d) ipHits.delete(k); }, 3_600_000).unref();

// ---- 요청 검증: 허용된 필드만 통과 ----
function sanitize(body) {
  if (!body || typeof body !== 'object') throw new Error('잘못된 요청 형식');
  const model = CFG.models.includes(body.model) ? body.model : CFG.defaultModel;
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 200) throw new Error('messages 형식 오류');
  for (const m of body.messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) throw new Error('messages role 오류');
    if (typeof m.content !== 'string') throw new Error('messages content는 문자열만 허용');
  }
  if (body.messages[body.messages.length - 1].role !== 'user') throw new Error('마지막 메시지는 user여야 해요');
  const out = {
    model,
    max_tokens: Math.max(1, Math.min(Number(body.max_tokens) || 1200, CFG.maxTokens)),
    messages: body.messages,
    thinking: { type: 'adaptive' },
  };
  if (typeof body.system === 'string') out.system = body.system.slice(0, 30_000);
  const effort = body.output_config && body.output_config.effort;
  out.output_config = { effort: ['low', 'medium', 'high'].includes(effort) ? effort : 'low' };
  if (body.stream === true) out.stream = true;
  if (!/haiku/.test(model)) out.fallbacks = 'default';
  return out;
}

function send(res, status, obj, headers = {}) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(status, { 'content-type': typeof obj === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', ...headers });
  res.end(body);
}
const apiError = (res, status, type, message) => send(res, status, { type: 'error', error: { type, message } });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, tooBig = false; const chunks = [];
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > CFG.maxBodyBytes) tooBig = true;
    req.on('data', c => { size += c.length; if (size > CFG.maxBodyBytes) tooBig = true; if (!tooBig) chunks.push(c); });
    req.on('end', () => tooBig ? reject(Object.assign(new Error('요청이 너무 커요. 대화를 조금 줄여 주세요.'), { status: 413 })) : resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  return (typeof xf === 'string' && xf.split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
}

async function proxyMessages(req, res) {
  if (!CFG.apiKey) return apiError(res, 503, 'api_error', '서버에 AI 키가 설정되지 않았어요. 오프라인 데모 모드를 이용해 주세요.');
  const limited = rateCheck(clientIp(req));
  if (limited) return apiError(res, 429, 'rate_limit_error', limited);
  let body;
  try { body = sanitize(JSON.parse(await readBody(req))); }
  catch (e) { return apiError(res, e.status || 400, 'invalid_request_error', e.message); }

  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  const betas = ['server-side-fallback-2026-07-01'];
  let up;
  try {
    up = await fetch(CFG.upstream + '/v1/messages?beta=true', {
      method: 'POST', signal: ac.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': CFG.apiKey,
        'anthropic-version': '2023-06-01',
        ...(body.fallbacks ? { 'anthropic-beta': betas.join(',') } : {}),
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (ac.signal.aborted) return;
    console.error('[upstream]', e.message);
    return apiError(res, 502, 'api_error', 'AI 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
  }
  if (!up.ok) {
    const txt = await up.text().catch(() => '');
    console.error('[upstream]', up.status, txt.slice(0, 300));
    // 키/결제 관련 내부 정보는 그대로 노출하지 않는다.
    const msg = up.status === 429 ? 'AI 서버가 바빠요. 잠시 후 다시 시도해 주세요.'
      : up.status === 401 || up.status === 403 ? '서버의 AI 키 설정에 문제가 있어요. 관리자에게 알려 주세요.'
      : up.status === 400 ? 'AI가 요청을 처리하지 못했어요. 대화를 조금 줄이거나 다시 시도해 주세요.'
      : 'AI 서버 오류가 발생했어요. 잠시 후 다시 시도해 주세요.';
    return apiError(res, up.status === 401 || up.status === 403 ? 502 : up.status, 'api_error', msg);
  }
  res.writeHead(200, {
    'content-type': up.headers.get('content-type') || 'application/json',
    'cache-control': 'no-cache', 'x-accel-buffering': 'no',
  });
  try {
    for await (const chunk of up.body) res.write(chunk);
    res.end();
  } catch (e) {
    if (!ac.signal.aborted) console.error('[stream]', e.message);
    res.end();
  }
}

let appCache = null, appMtime = 0;
function serveApp(res) {
  try {
    const st = fs.statSync(CFG.appFile);
    if (!appCache || st.mtimeMs !== appMtime) { appCache = fs.readFileSync(CFG.appFile); appMtime = st.mtimeMs; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    res.end(appCache);
  } catch { send(res, 500, 'app not built'); }
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) return serveApp(res);
      if (req.method === 'GET' && url.pathname === '/api/health')
        return send(res, 200, { ok: true, ai: !!CFG.apiKey, models: CFG.models, defaultModel: CFG.defaultModel });
      if (url.pathname === '/api/anthropic/v1/messages') {
        if (req.method === 'OPTIONS') return send(res, 204, '');
        if (req.method === 'POST') return await proxyMessages(req, res);
      }
      send(res, 404, 'not found');
    } catch (e) {
      console.error('[server]', e);
      if (!res.headersSent) apiError(res, 500, 'api_error', '서버 오류');
      else res.end();
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(CFG.port, CFG.host, () =>
    console.log(`CharTalk server on http://${CFG.host}:${CFG.port} (AI ${CFG.apiKey ? 'ON' : 'OFF'}, models: ${CFG.models.join(',')})`));
}

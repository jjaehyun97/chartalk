// CharTalk 서버: 앱(dist/index.html) 제공 + Anthropic Messages API 중계(서버 보관 키 사용).
// 의존성 없음. 환경변수는 server/.env (KEY=VALUE) 또는 프로세스 환경에서 읽는다.
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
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
  // 8790은 이 VM의 다른 서비스가 쓰므로 기본값은 8795.
  port: Number(process.env.PORT || 8795),
  host: process.env.HOST || '127.0.0.1',
  apiKey: process.env.ANTHROPIC_API_KEY || '',
  upstream: (process.env.ANTHROPIC_UPSTREAM || 'https://api.anthropic.com').replace(/\/$/, ''),
  models: (process.env.ALLOWED_MODELS || 'claude-opus-5-5,claude-sonnet-5-5,claude-haiku-5-5').split(',').map(s => s.trim()).filter(Boolean),
  defaultModel: process.env.DEFAULT_MODEL || 'claude-opus-5-5',
  maxTokens: Number(process.env.MAX_TOKENS_CAP || 2400),
  maxBodyBytes: Number(process.env.MAX_BODY_BYTES || 200_000),
  maxSystemChars: Number(process.env.MAX_SYSTEM_CHARS || 20_000),
  maxMessagesChars: Number(process.env.MAX_MESSAGES_CHARS || 40_000),
  maxEffort: process.env.MAX_EFFORT === 'high' ? 'high' : process.env.MAX_EFFORT === 'low' ? 'low' : 'medium',
  perMinute: Number(process.env.RATE_PER_MINUTE || 12),
  perDayIp: Number(process.env.RATE_PER_DAY_IP || 300),
  perDayAll: Number(process.env.RATE_PER_DAY_ALL || 3000),
  maxConcurrent: Number(process.env.MAX_CONCURRENT || 20),
  maxConcurrentIp: Number(process.env.MAX_CONCURRENT_IP || 3),
  upstreamTimeoutMs: Number(process.env.UPSTREAM_TIMEOUT_MS || 120_000),
  streamIdleMs: Number(process.env.STREAM_IDLE_MS || 60_000),
  // 추가로 허용할 출처(쉼표 구분). 기본은 요청의 Host와 같은 출처만 허용.
  origins: (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean),
  appFile: process.env.APP_FILE || path.join(ROOT, 'dist', 'index.html'),
};

// ---- 요청 제한 ----
// 분당 제한은 모든 시도에 적용한다. 일일 한도는 검증을 통과해 실제로 업스트림에 보낸 요청만 센다
// (업스트림이 실패하면 되돌린다). 잘못된 요청으로 다른 사람의 한도를 소진시킬 수 없게 하기 위함.
const ipHits = new Map(); // ip -> {min:[ts], day, dayCount}
let global = { day: '', count: 0 };
const today = () => new Date().toISOString().slice(0, 10);
function ipState(ip) {
  const d = today();
  if (global.day !== d) global = { day: d, count: 0 };
  let h = ipHits.get(ip);
  if (!h || h.day !== d) { h = { min: [], day: d, dayCount: 0 }; ipHits.set(ip, h); }
  return h;
}
function minuteCheck(ip) {
  const now = Date.now(), h = ipState(ip);
  h.min = h.min.filter(t => now - t < 60_000);
  if (h.min.length >= CFG.perMinute) return '요청이 너무 잦아요. 잠시 후 다시 시도해 주세요.';
  h.min.push(now);
  return null;
}
function dayReserve(ip) {
  const h = ipState(ip);
  if (h.dayCount >= CFG.perDayIp) return '오늘 사용할 수 있는 대화량을 모두 썼어요. 내일 다시 이용해 주세요.';
  if (global.count >= CFG.perDayAll) return '오늘 서버 전체 대화량이 소진됐어요. 내일 다시 이용해 주세요.';
  h.dayCount++; global.count++;
  return null;
}
function dayRefund(ip) {
  const h = ipState(ip);
  if (h.dayCount > 0) h.dayCount--;
  if (global.count > 0) global.count--;
}
setInterval(() => { const d = today(); for (const [k, v] of ipHits) if (v.day !== d) ipHits.delete(k); }, 3_600_000).unref();

// ---- 동시 요청 제한 ----
let active = 0;
const activeIp = new Map();
function acquire(ip) {
  const n = activeIp.get(ip) || 0;
  if (active >= CFG.maxConcurrent) return '지금 서버가 바빠요. 잠시 후 다시 시도해 주세요.';
  if (n >= CFG.maxConcurrentIp) return '이전 답변이 아직 진행 중이에요. 잠시 후 다시 시도해 주세요.';
  active++; activeIp.set(ip, n + 1);
  let done = false;
  return () => {
    if (done) return; done = true;
    active--;
    const m = (activeIp.get(ip) || 1) - 1;
    if (m <= 0) activeIp.delete(ip); else activeIp.set(ip, m);
  };
}

// ---- 요청 검증: 허용된 필드만 통과 ----
const EFFORTS = ['low', 'medium', 'high'];
function bad(msg) { return Object.assign(new Error(msg), { status: 400 }); }
function sanitize(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('잘못된 요청 형식이에요.');
  const model = CFG.models.includes(body.model) ? body.model : CFG.defaultModel;
  if (!Array.isArray(body.messages) || !body.messages.length || body.messages.length > 200) throw bad('messages 형식이 올바르지 않아요.');
  let total = 0;
  const messages = body.messages.map(m => {
    if (!m || typeof m !== 'object' || (m.role !== 'user' && m.role !== 'assistant')) throw bad('messages role이 올바르지 않아요.');
    if (typeof m.content !== 'string') throw bad('messages content는 문자열만 허용돼요.');
    total += m.content.length;
    return { role: m.role, content: m.content }; // 허용 필드만 새 객체로
  });
  if (total > CFG.maxMessagesChars) throw Object.assign(new Error('대화가 너무 길어요. 새 대화를 시작해 주세요.'), { status: 413 });
  if (messages[messages.length - 1].role !== 'user') throw bad('마지막 메시지는 user여야 해요.');
  const out = {
    model,
    max_tokens: Math.max(1, Math.min(Number(body.max_tokens) || 1200, CFG.maxTokens)),
    messages,
  };
  // thinking은 클라이언트가 요청했을 때만(요약 요청 등은 thinking 없이).
  if (body.thinking && body.thinking.type === 'adaptive') out.thinking = { type: 'adaptive' };
  if (typeof body.system === 'string') {
    if (body.system.length > CFG.maxSystemChars) throw Object.assign(new Error('캐릭터 설정이 너무 길어요.'), { status: 413 });
    out.system = body.system;
  }
  const effort = body.output_config && body.output_config.effort;
  const cap = EFFORTS.indexOf(CFG.maxEffort);
  const want = EFFORTS.indexOf(effort);
  out.output_config = { effort: EFFORTS[want < 0 ? 0 : Math.min(want, cap)] };
  if (body.stream === true) out.stream = true;
  if (!/haiku/.test(model)) out.fallbacks = 'default';
  return out;
}

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};
function send(res, status, obj, headers = {}) {
  const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
  res.writeHead(status, { 'content-type': typeof obj === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8', ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
// 서버가 만든 오류는 SDK가 재시도하지 않도록 x-should-retry:false 를 붙인다.
const apiError = (res, status, type, message, headers = {}) =>
  send(res, status, { type: 'error', error: { type, message } }, { 'x-should-retry': 'false', ...headers });

const tooLarge = () => Object.assign(new Error('요청이 너무 커요. 대화를 조금 줄여 주세요.'), { status: 413 });
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0, settled = false; const chunks = [];
    const fail = e => { if (settled) return; settled = true; reject(e); };
    req.on('data', c => {
      if (settled) return;
      size += c.length;
      if (size > CFG.maxBodyBytes) { req.pause(); return fail(tooLarge()); }
      chunks.push(c);
    });
    req.on('end', () => { if (!settled) { settled = true; resolve(Buffer.concat(chunks).toString('utf8')); } });
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('aborted')));
  });
}

function clientIp(req) {
  const xf = req.headers['x-forwarded-for'];
  return (typeof xf === 'string' && xf.split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';
}

// 다른 사이트가 방문자의 브라우저로 중계를 호출하지 못하게 한다(CSRF).
function originError(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return '다른 사이트에서 보낸 요청은 허용되지 않아요.';
  const origin = req.headers.origin;
  if (origin !== undefined) {
    let host = null;
    try { host = new URL(origin).host; } catch { /* "null" 등 */ }
    const same = host && host === req.headers.host;
    if (!same && !CFG.origins.includes(String(origin).replace(/\/$/, ''))) return '허용되지 않은 출처의 요청이에요.';
  }
  const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (ct !== 'application/json') return 415;
  return null;
}

function closeAfter(res) { res.setHeader('connection', 'close'); res.shouldKeepAlive = false; }

async function proxyMessages(req, res) {
  const oe = originError(req);
  if (oe === 415) { closeAfter(res); return apiError(res, 415, 'invalid_request_error', 'content-type은 application/json 이어야 해요.'); }
  if (oe) { closeAfter(res); return apiError(res, 403, 'permission_error', oe); }
  if (Number(req.headers['content-length'] || 0) > CFG.maxBodyBytes) { closeAfter(res); return apiError(res, 413, 'invalid_request_error', tooLarge().message); }
  if (!CFG.apiKey) { closeAfter(res); return apiError(res, 503, 'api_error', '서버에 AI 키가 설정되지 않았어요. 오프라인 데모 모드를 이용해 주세요.'); }
  const ip = clientIp(req);
  const limited = minuteCheck(ip);
  if (limited) { closeAfter(res); return apiError(res, 429, 'rate_limit_error', limited); }
  let body;
  try {
    const raw = await readBody(req);
    let parsed;
    try { parsed = JSON.parse(raw); } catch { throw bad('요청 JSON 형식이 올바르지 않아요.'); }
    body = sanitize(parsed);
  } catch (e) {
    if (e.message === 'aborted') return;
    closeAfter(res);
    return apiError(res, e.status || 400, 'invalid_request_error', e.message);
  }
  const daily = dayReserve(ip);
  if (daily) return apiError(res, 429, 'rate_limit_error', daily);
  const release = acquire(ip);
  if (typeof release === 'string') { dayRefund(ip); return apiError(res, 429, 'rate_limit_error', release); }

  const ac = new AbortController();
  let charged = false;
  res.on('close', () => { release(); if (!res.writableFinished) ac.abort(); });
  const signal = AbortSignal.any([ac.signal, AbortSignal.timeout(CFG.upstreamTimeoutMs)]);
  const betas = ['server-side-fallback-2026-07-01'];
  try {
    let up;
    try {
      up = await fetch(CFG.upstream + '/v1/messages?beta=true', {
        method: 'POST', signal,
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
      console.error('[upstream]', e.name, e.message);
      const timeout = e.name === 'TimeoutError';
      return apiError(res, timeout ? 504 : 502, 'api_error', timeout ? 'AI 응답이 너무 오래 걸려요. 잠시 후 다시 시도해 주세요.' : 'AI 서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.');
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
    charged = true;
    const isSse = /event-stream/.test(up.headers.get('content-type') || '');
    res.writeHead(200, {
      'content-type': up.headers.get('content-type') || 'application/json',
      'cache-control': 'no-cache', 'x-accel-buffering': 'no', ...SECURITY_HEADERS,
    });
    let idle;
    const arm = () => { clearTimeout(idle); idle = setTimeout(() => ac.abort(new Error('idle')), CFG.streamIdleMs); };
    try {
      arm();
      for await (const chunk of up.body) {
        arm();
        if (!res.write(chunk)) await new Promise(r => { res.once('drain', r); res.once('close', r); });
        if (res.destroyed) break;
      }
      clearTimeout(idle);
      res.end();
    } catch (e) {
      clearTimeout(idle);
      if (res.destroyed) return;
      console.error('[stream]', e.message);
      // 스트림 도중 끊김: 브라우저 SDK가 이해하는 SSE error 이벤트로 알려 준다.
      if (isSse) res.write('event: error\ndata: ' + JSON.stringify({ type: 'error', error: { type: 'api_error', message: '답변을 받는 중 연결이 끊겼어요. 다시 시도해 주세요.' } }) + '\n\n');
      res.end();
    }
  } finally {
    if (!charged) dayRefund(ip);
    release();
  }
}

// 앱 HTML: 서버가 있다는 표식(meta)을 넣고, 인라인 스크립트 해시로 CSP를 만든다.
let app = null, appMtime = 0;
function loadApp() {
  const st = fs.statSync(CFG.appFile);
  if (app && st.mtimeMs === appMtime) return app;
  let html = fs.readFileSync(CFG.appFile, 'utf8');
  html = html.replace(/<head>/i, '<head>\n<meta name="chartalk-server" content="1">');
  const hashes = [];
  html.replace(/<script>([\s\S]*?)<\/script>/gi, (_, js) => { hashes.push(`'sha256-${crypto.createHash('sha256').update(js, 'utf8').digest('base64')}'`); return _; });
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${hashes.join(' ')} https://esm.sh`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://api.anthropic.com https://esm.sh",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
  app = { body: Buffer.from(html, 'utf8'), csp };
  appMtime = st.mtimeMs;
  return app;
}
function serveApp(req, res) {
  let a;
  try { a = loadApp(); } catch { return send(res, 500, 'app not built'); }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'content-length': a.body.length,
    'content-security-policy': a.csp, 'x-frame-options': 'DENY',
    'strict-transport-security': 'max-age=15552000', ...SECURITY_HEADERS,
  });
  res.end(req.method === 'HEAD' ? undefined : a.body);
}

export function createServer() {
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    try {
      if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/' || url.pathname === '/index.html')) return serveApp(req, res);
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
  // 느린 요청(slowloris)으로 연결을 오래 붙잡지 못하게 한다. 응답 스트리밍 시간과는 무관.
  srv.headersTimeout = 10_000;
  srv.requestTimeout = 30_000;
  return srv;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(CFG.port, CFG.host, () =>
    console.log(`CharTalk server on http://${CFG.host}:${CFG.port} (AI ${CFG.apiKey ? 'ON' : 'OFF'}, models: ${CFG.models.join(',')})`));
}

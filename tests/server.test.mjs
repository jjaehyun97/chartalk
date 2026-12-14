// 서버 중계 테스트: 가짜 Anthropic(업스트림)을 띄우고 실제 서버 + 브라우저로 끝까지 확인한다.
// 실행: node tests/server.test.mjs
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UP_PORT = 18791, APP_PORT = 18790;
const BASE = `http://127.0.0.1:${APP_PORT}/`;
let passed = 0, failed = 0;
const received = [];
const hanging = []; // 응답하지 않는 업스트림 요청 {req,res,closed}

function sse(res, text, stopReason = 'end_turn') {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  ev('message_start', { message: { id: 'msg_test', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 0 } } });
  ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  const parts = text.match(/.{1,6}/gs) || [];
  let i = 0;
  const tick = setInterval(() => {
    if (i < parts.length) { ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: parts[i++] } }); return; }
    clearInterval(tick);
    ev('content_block_stop', { index: 0 });
    ev('message_delta', { delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 20 } });
    ev('message_stop', {});
    res.end();
  }, 15);
}

const upstream = http.createServer((req, res) => {
  let b = ''; req.on('data', c => b += c); req.on('end', () => {
    const body = JSON.parse(b || '{}');
    received.push({ url: req.url, headers: req.headers, body });
    const last = body.messages?.[body.messages.length - 1]?.content || '';
    if (/행테스트/.test(last)) { const h = { req, res, closed: false }; hanging.push(h); res.on('close', () => { h.closed = true; }); return; }
    if (/끊김테스트/.test(last)) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message: { id: 'msg_cut', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      for (let i = 0; i < 5; i++) ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: '부분' + i } });
      return setTimeout(() => res.socket.destroy(), 50);
    }
    if (/에러테스트/.test(last)) { res.writeHead(500, { 'content-type': 'application/json' }); return res.end('{"type":"error","error":{"type":"api_error","message":"secret internal detail"}}'); }
    const reply = /몇 살/.test(last) ? '*꼬리를 살랑인다* "짐은 올해로 세 살이다냥. 고양이 나이로는 어엿한 황제다냥!"' : '*고개를 끄덕인다* "그렇구나, 더 이야기해 줘."';
    if (body.stream) sse(res, reply);
    else { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text: '- 요약' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }
  });
});

async function test(name, fn) {
  try { await fn(); passed++; console.log('PASS ', name); }
  catch (e) { failed++; console.log('FAIL ', name, '\n     ', String(e && e.message || e).split('\n')[0]); }
}
const assert = (c, m) => { if (!c) throw new Error(m); };

function startApp(env) {
  const p = spawn(process.execPath, [path.join(ROOT, 'server', 'server.mjs')], {
    env: { ...process.env, PORT: String(APP_PORT), HOST: '127.0.0.1', ANTHROPIC_UPSTREAM: `http://127.0.0.1:${UP_PORT}`, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server start timeout')), 8000);
    p.stdout.on('data', d => { if (/CharTalk server on/.test(String(d))) { clearTimeout(t); resolve(p); } });
    p.on('exit', c => reject(new Error('server exited ' + c)));
  });
}
const stopApp = p => new Promise(r => { p.removeAllListeners('exit'); p.on('exit', r); p.kill(); });
const post = (body, ip = '10.0.0.1') => fetch(BASE + 'api/anthropic/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip, 'x-api-key': 'client-should-be-ignored' }, body: JSON.stringify(body) });

await new Promise(r => upstream.listen(UP_PORT, '127.0.0.1', r));

// ---------- 1) 키 없는 서버 ----------
let app = await startApp({ ANTHROPIC_API_KEY: '' });
await test('키 없음: /api/health ai=false, 중계는 503 친화 메시지', async () => {
  const h = await (await fetch(BASE + 'api/health')).json();
  assert(h.ok && h.ai === false, JSON.stringify(h));
  const r = await post({ model: 'claude-opus-5-5', max_tokens: 10, messages: [{ role: 'user', content: 'hi' }] });
  assert(r.status === 503, 'status ' + r.status);
  assert(/오프라인/.test((await r.json()).error.message), 'message');
});
await test('키 없음: 앱은 오프라인 모드 유지, 서버 AI 옵션 없음', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(BASE + '#/me'); await page.waitForTimeout(800);
  const opts = await page.$$eval('[data-testid=mode-select] option', os => os.map(o => o.value));
  const mode = await page.evaluate(() => CT.store.getSettings().mode);
  await b.close();
  assert(!opts.includes('server') && mode === 'offline', JSON.stringify({ opts, mode }));
});
await stopApp(app);

// ---------- 2) 키 있는 서버 ----------
app = await startApp({ ANTHROPIC_API_KEY: 'sk-ant-server-secret', RATE_PER_MINUTE: '5', MAX_TOKENS_CAP: '2400' });

await test('검증: 허용 외 모델→기본 모델, max_tokens 상한, 서버 키만 사용, 불필요 필드 제거', async () => {
  received.length = 0;
  const r = await post({ model: 'claude-evil-model', max_tokens: 999999, temperature: 2, tools: [{ name: 'x' }], thinking: { type: 'adaptive' }, messages: [{ role: 'user', content: '안녕' }] }, '10.0.0.2');
  assert(r.status === 200, 'status ' + r.status); await r.text();
  const up = received[0];
  assert(up.headers['x-api-key'] === 'sk-ant-server-secret', 'key');
  assert(up.body.model === 'claude-opus-5-5', 'model ' + up.body.model);
  assert(up.body.max_tokens === 2400, 'max_tokens ' + up.body.max_tokens);
  assert(!('temperature' in up.body) && !('tools' in up.body), 'stripped');
  assert(up.body.thinking?.type === 'adaptive' && up.body.output_config?.effort === 'low', 'thinking/effort');
  assert(up.body.fallbacks === 'default' && /server-side-fallback/.test(up.headers['anthropic-beta'] || ''), 'fallbacks');
});
await test('검증: haiku는 fallbacks 없음, 마지막이 assistant면 400, 잘못된 JSON 400', async () => {
  received.length = 0;
  let r = await post({ model: 'claude-haiku-5-5', max_tokens: 50, messages: [{ role: 'user', content: '안녕' }] }, '10.0.0.3'); await r.text();
  assert(received[0].body.model === 'claude-haiku-5-5' && !('fallbacks' in received[0].body) && !received[0].headers['anthropic-beta'], 'haiku');
  r = await post({ model: 'claude-opus-5-5', max_tokens: 50, messages: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] }, '10.0.0.3');
  assert(r.status === 400, 'prefill ' + r.status); await r.text();
  r = await fetch(BASE + 'api/anthropic/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert(r.status === 400, 'bad json ' + r.status);
  assert(/[가-힣]/.test((await r.json()).error.message), 'bad json message korean');
});
await test('요청 제한: 분당 한도 초과 시 429 + 한국어 메시지', async () => {
  let last;
  for (let i = 0; i < 6; i++) { last = await post({ max_tokens: 5, messages: [{ role: 'user', content: 'x' }] }, '10.9.9.9'); if (last.status !== 429) await last.text(); }
  assert(last.status === 429, 'status ' + last.status);
  assert(/잠시 후/.test((await last.json()).error.message), 'msg');
});
await test('업스트림 오류는 내부 내용을 숨기고 친화 메시지로', async () => {
  const r = await post({ max_tokens: 5, messages: [{ role: 'user', content: '에러테스트' }] }, '10.0.0.4');
  const j = await r.json();
  assert(r.status === 500 && !/secret internal/.test(JSON.stringify(j)) && /오류/.test(j.error.message), JSON.stringify(j));
});
await test('너무 큰 요청 413', async () => {
  const r = await post({ messages: [{ role: 'user', content: 'x'.repeat(300000) }] }, '10.0.0.5');
  assert(r.status === 413, 'status ' + r.status);
});

await test('브라우저 E2E: 자동으로 서버 AI 모드 → 질문에 AI 답변 스트리밍 표시', async () => {
  received.length = 0;
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 375, height: 812 } });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await page.goto(BASE);
  await page.waitForFunction(() => CT.store.getSettings().mode === 'server', null, { timeout: 8000 });
  await page.evaluate(() => CT.store.saveSettings({ persona: { name: '지우', bio: '' } }));
  await page.locator('[data-testid=char-card]').first().click();
  await page.click('[data-testid=start-chat]');
  await page.fill('[data-testid=chat-input]', '너 몇 살이야?');
  await page.click('[data-testid=send-btn]');
  await page.waitForFunction(() => /세 살/.test([...document.querySelectorAll('[data-testid=msg-assistant]')].pop()?.innerText || ''), null, { timeout: 30000 });
  await page.waitForSelector('[data-testid=send-btn]', { timeout: 10000 });
  const saved = await page.evaluate(() => { const c = CT.store.listChats()[0]; const m = c.messages[c.messages.length - 1]; return m.variants[m.sel]; });
  const up = received.find(x => x.body.stream);
  await page.goto(BASE + '#/me'); await page.waitForTimeout(300);
  const meText = await page.innerText('body');
  const keyVisible = await page.isVisible('[data-testid=apikey-input]');
  await b.close();
  assert(/세 살/.test(saved), 'saved ' + saved);
  assert(up && up.headers['x-api-key'] === 'sk-ant-server-secret', 'server key used');
  assert(/지우/.test(up.body.system) && /직접 답한다/.test(up.body.system), 'system prompt');
  assert(up.body.messages.at(-1).role === 'user' && /몇 살/.test(up.body.messages.at(-1).content), 'messages');
  assert(/서버 AI 모드/.test(meText) && !keyVisible, 'me page');
  assert(errs.length === 0, 'console errors: ' + errs.join(' | '));
});
await test('브라우저: 사용자가 오프라인을 직접 고르면 새로고침 후에도 유지', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(BASE + '#/me');
  await page.waitForFunction(() => CT.store.getSettings().mode === 'server');
  await page.waitForSelector('[data-testid=mode-select] option[value=server]', { state: 'attached' });
  await page.selectOption('[data-testid=mode-select]', 'offline');
  await page.click('[data-testid=settings-save]');
  await page.reload(); await page.waitForTimeout(1000);
  const mode = await page.evaluate(() => CT.store.getSettings().mode);
  await b.close();
  assert(mode === 'offline', mode);
});

await stopApp(app);

// ---------- 3) 보안/견고성 회귀 테스트 ----------
app = await startApp({
  ANTHROPIC_API_KEY: 'sk-ant-server-secret', RATE_PER_MINUTE: '100', RATE_PER_DAY_IP: '3', RATE_PER_DAY_ALL: '5',
  UPSTREAM_TIMEOUT_MS: '1500', MAX_CONCURRENT_IP: '2', MAX_BODY_BYTES: '200000',
});
const ok1 = (content = 'x') => ({ max_tokens: 5, messages: [{ role: 'user', content }] });
const raw = (headers, body) => fetch(BASE + 'api/anthropic/v1/messages', { method: 'POST', headers, body });

await test('CSRF: 다른 출처 Origin 403, cross-site 403, JSON 아닌 content-type 415 (업스트림 호출 없음)', async () => {
  received.length = 0;
  let r = await raw({ 'content-type': 'application/json', origin: 'https://evil.example', 'x-forwarded-for': '10.3.0.1' }, JSON.stringify(ok1()));
  assert(r.status === 403, 'origin ' + r.status); await r.text();
  r = await raw({ 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', 'x-forwarded-for': '10.3.0.1' }, JSON.stringify(ok1()));
  assert(r.status === 403, 'sec-fetch-site ' + r.status); await r.text();
  r = await raw({ 'content-type': 'text/plain', 'x-forwarded-for': '10.3.0.1' }, JSON.stringify(ok1()));
  assert(r.status === 415, 'text/plain ' + r.status); await r.text();
  r = await raw({ 'content-type': 'application/json', origin: `http://127.0.0.1:${APP_PORT}`, 'sec-fetch-site': 'same-origin', 'x-forwarded-for': '10.3.0.9' }, JSON.stringify(ok1()));
  assert(r.status === 200, 'same origin ' + r.status); await r.text();
  assert(received.length === 1, 'upstream calls ' + received.length);
});

await test('CSRF: 다른 사이트 페이지의 no-cors fetch·form 제출이 업스트림을 호출하지 못함', async () => {
  const EVIL_PORT = 18793;
  const evil = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(`<form id=f method=POST enctype="text/plain" action="${BASE}api/anthropic/v1/messages"><input name='{"messages":[{"role":"user","content":"x"}],"a":"' value='"}'></form>
<script>fetch('${BASE}api/anthropic/v1/messages',{method:'POST',mode:'no-cors',headers:{'content-type':'text/plain'},body:JSON.stringify({messages:[{role:'user',content:'x'}]})}).finally(()=>document.getElementById('f').submit());</script>`);
  });
  await new Promise(r => evil.listen(EVIL_PORT, '127.0.0.1', r));
  received.length = 0;
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(`http://localhost:${EVIL_PORT}/`);
  await page.waitForTimeout(1500);
  await b.close(); evil.close();
  assert(received.length === 0, 'upstream calls ' + received.length);
});

await test('쿼터: 잘못된 요청은 일일 한도를 쓰지 않고, 업스트림 실패는 되돌림', async () => {
  for (let i = 0; i < 12; i++) { const r = await raw({ 'content-type': 'application/json', 'x-forwarded-for': '10.4.0.' + (i % 3) }, 'garbage'); assert(r.status === 400, 'garbage ' + r.status); await r.text(); }
  for (let i = 0; i < 4; i++) { const r = await post(ok1('에러테스트'), '10.4.1.1'); assert(r.status === 500, 'upstream err ' + r.status); assert(r.headers.get('x-should-retry') === 'false', 'no retry hdr'); await r.text(); }
  const r = await post(ok1(), '10.4.9.9');
  assert(r.status === 200, 'victim ' + r.status); await r.text();
});

await test('쿼터: 일일 IP 한도 소진 시 429 + x-should-retry:false + 한국어', async () => {
  let r;
  for (let i = 0; i < 3; i++) { r = await post(ok1(), '10.5.0.1'); assert(r.status === 200, 'ok ' + r.status); await r.text(); }
  r = await post(ok1(), '10.5.0.1');
  assert(r.status === 429 && r.headers.get('x-should-retry') === 'false', 'status ' + r.status);
  assert(/내일/.test((await r.json()).error.message), 'msg');
});

await stopApp(app);
app = await startApp({ ANTHROPIC_API_KEY: 'sk-ant-server-secret', RATE_PER_MINUTE: '100', UPSTREAM_TIMEOUT_MS: '1500', MAX_CONCURRENT_IP: '2' });

await test('비용 상한: system·messages 길이 초과 413, effort high→medium, 메시지 추가 필드 제거, thinking 미요청 시 없음', async () => {
  received.length = 0;
  let r = await post({ system: 'S'.repeat(20001), messages: [{ role: 'user', content: 'x' }] }, '10.6.0.1');
  assert(r.status === 413, 'system ' + r.status); await r.text();
  r = await post({ messages: [{ role: 'user', content: '가'.repeat(25000) }, { role: 'assistant', content: 'a' }, { role: 'user', content: '가'.repeat(15001) }] }, '10.6.0.1');
  assert(r.status === 413, 'messages ' + r.status); await r.text();
  assert(received.length === 0, 'no upstream');
  r = await post({ output_config: { effort: 'high' }, messages: [{ role: 'user', content: 'x', cache_control: { type: 'ephemeral' }, extra_field: { evil: 1 } }] }, '10.6.0.1');
  assert(r.status === 200, 'ok ' + r.status); await r.text();
  const up = received[0].body;
  assert(up.output_config.effort === 'medium', 'effort ' + up.output_config.effort);
  assert(JSON.stringify(up.messages) === '[{"role":"user","content":"x"}]', JSON.stringify(up.messages));
  assert(!('thinking' in up), 'thinking ' + JSON.stringify(up.thinking));
});

await test('업스트림 타임아웃 504, IP별 동시 요청 상한 429, 클라이언트 중단이 업스트림까지 전달', async () => {
  hanging.length = 0;
  const t0 = Date.now();
  const p1 = post(ok1('행테스트'), '10.7.0.1'), p2 = post(ok1('행테스트'), '10.7.0.1');
  await new Promise(r => setTimeout(r, 300));
  const r3 = await post(ok1(), '10.7.0.1');
  assert(r3.status === 429, 'concurrent ' + r3.status); await r3.text();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert(r1.status === 504 && r2.status === 504, 'timeout ' + r1.status + ' ' + r2.status);
  assert(Date.now() - t0 < 5000, 'took ' + (Date.now() - t0));
  await r1.text(); await r2.text();
  const r4 = await post(ok1(), '10.7.0.1'); // 슬롯이 해제됨
  assert(r4.status === 200, 'after ' + r4.status); await r4.text();
  hanging.length = 0;
  const ac = new AbortController();
  const p = fetch(BASE + 'api/anthropic/v1/messages', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.7.0.2' }, body: JSON.stringify(ok1('행테스트')) }).catch(() => null);
  await new Promise(r => setTimeout(r, 300)); ac.abort(); await p;
  await new Promise(r => setTimeout(r, 500));
  assert(hanging.length === 1 && hanging[0].closed, 'upstream closed ' + JSON.stringify(hanging.map(h => h.closed)));
});

await test('Content-Length 초과 선언 시 바디를 기다리지 않고 즉시 413', async () => {
  const net = await import('node:net');
  const res = await new Promise((resolve, reject) => {
    const s = net.connect(APP_PORT, '127.0.0.1', () => {
      s.write(`POST /api/anthropic/v1/messages HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 1000000000\r\n\r\n{`);
    });
    let d = ''; const t0 = Date.now();
    s.on('data', c => { d += c; if (/\r\n\r\n/.test(d)) { s.destroy(); resolve({ d, ms: Date.now() - t0 }); } });
    s.on('error', reject);
    setTimeout(() => { s.destroy(); reject(new Error('no response in 2s')); }, 2000);
  });
  assert(/^HTTP\/1\.1 413/.test(res.d), res.d.split('\r\n')[0]);
});

await test('앱 응답 보안 헤더(CSP·X-Frame-Options·HSTS), HEAD / 200, 서버 표식 meta', async () => {
  const r = await fetch(BASE);
  const html = await r.text();
  const csp = r.headers.get('content-security-policy') || '';
  assert(/frame-ancestors 'none'/.test(csp) && /script-src 'self' 'sha256-/.test(csp), 'csp ' + csp);
  assert(r.headers.get('x-frame-options') === 'DENY' && /max-age/.test(r.headers.get('strict-transport-security') || ''), 'xfo/hsts');
  assert(/<meta name="chartalk-server"/.test(html), 'marker');
  const h = await fetch(BASE, { method: 'HEAD' });
  assert(h.status === 200, 'HEAD ' + h.status);
});

await test('스트림 도중 끊김: 영어 SDK 원문 대신 한국어 안내, 다시 시도 가능', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(BASE);
  await page.waitForFunction(() => CT.store.getSettings().mode === 'server', null, { timeout: 8000 });
  await page.locator('[data-testid=char-card]').first().click();
  await page.click('[data-testid=start-chat]');
  await page.fill('[data-testid=chat-input]', '끊김테스트');
  await page.click('[data-testid=send-btn]');
  await page.waitForFunction(() => /연결이 끊겼어요/.test(document.body.innerText), null, { timeout: 15000 });
  const txt = await page.innerText('body');
  await b.close();
  assert(!/stream ended|without producing/i.test(txt), 'english leaked');
});

await test('서버 모드: 서버의 한국어 오류 메시지를 그대로 표시(503 키 없음 등)', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(BASE);
  await page.waitForFunction(() => CT.store.getSettings().mode === 'server', null, { timeout: 8000 });
  await page.route('**/api/anthropic/v1/messages*', route => route.fulfill({ status: 429, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' }, body: JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: '오늘 사용할 수 있는 대화량을 모두 썼어요. 내일 다시 이용해 주세요.' } }) }));
  await page.locator('[data-testid=char-card]').first().click();
  await page.click('[data-testid=start-chat]');
  await page.fill('[data-testid=chat-input]', '안녕');
  await page.click('[data-testid=send-btn]');
  await page.waitForFunction(() => /내일 다시 이용해/.test(document.body.innerText), null, { timeout: 15000 });
  await b.close();
});

await test('detect 전 마이 화면: 저장된 server 모드 유지, 입력 중인 닉네임은 detect 후에도 보존', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(BASE + '#/home');
  await page.waitForFunction(() => CT.store.getSettings().mode === 'server');
  await page.route('**/api/health', async route => { await new Promise(r => setTimeout(r, 2000)); route.continue(); });
  await page.goto(BASE + '#/me');
  await page.waitForSelector('[data-testid=mode-select]');
  const before = await page.$eval('[data-testid=mode-select]', s => s.value);
  await page.fill('[data-testid=persona-name]', '타이핑중');
  await page.waitForFunction(() => CT.server.info() && CT.server.info().ai, null, { timeout: 8000 });
  await page.waitForTimeout(200);
  const name = await page.$eval('[data-testid=persona-name]', i => i.value);
  const after = await page.$eval('[data-testid=mode-select]', s => s.value);
  await b.close();
  assert(before === 'server', 'before detect ' + before);
  assert(name === '타이핑중', 'name ' + name);
  assert(after === 'server', 'after ' + after);
});

await test('detect 전 마이 화면(첫 방문): 입력 중이어도 detect 후 모드 선택이 server로 갱신', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.route('**/api/health', async route => { await new Promise(r => setTimeout(r, 1500)); route.continue(); });
  await page.goto(BASE + '#/me');
  await page.fill('[data-testid=persona-name]', '새사람');
  await page.waitForFunction(() => CT.server.info() && CT.server.info().ai, null, { timeout: 8000 });
  await page.waitForTimeout(200);
  const v = await page.$eval('[data-testid=mode-select]', s => s.value);
  await page.click('[data-testid=settings-save]');
  const s = await page.evaluate(() => CT.store.getSettings());
  await b.close();
  assert(v === 'server' && s.mode === 'server' && !s.modeChosen && s.persona.name === '새사람', JSON.stringify({ v, mode: s.mode, chosen: s.modeChosen }));
});

// 서버 모드에서 닉네임만 저장 → 키 없는 서버 → 키 있는 서버로 돌아오면 server 모드로 복구되는지
{
  const b = await chromium.launch(); const ctx = await b.newContext(); const page = await ctx.newPage();
  await page.goto(BASE + '#/me');
  await page.waitForFunction(() => CT.store.getSettings().mode === 'server');
  await page.waitForSelector('[data-testid=mode-select] option[value=server]', { state: 'attached' });
  await page.fill('[data-testid=persona-name]', '지우');
  await page.click('[data-testid=settings-save]');
  const s1 = await page.evaluate(() => CT.store.getSettings());
  await stopApp(app);
  app = await startApp({ ANTHROPIC_API_KEY: '' });
  await page.reload(); await page.waitForFunction(() => CT.server.info());
  await page.waitForTimeout(200);
  const s2 = await page.evaluate(() => CT.store.getSettings());
  await stopApp(app);
  app = await startApp({ ANTHROPIC_API_KEY: 'sk-ant-server-secret', RATE_PER_MINUTE: '100' });
  await page.reload(); await page.waitForFunction(() => CT.server.info());
  await page.waitForTimeout(200);
  const s3 = await page.evaluate(() => CT.store.getSettings());
  // 일시적 연결 실패: 저장값을 잃지 않고 다음 확인에서 복구
  await page.route('**/api/health', route => route.abort());
  await page.reload(); await page.waitForTimeout(500);
  const failInfo = await page.evaluate(() => CT.server.info());
  await page.unroute('**/api/health');
  await page.goto(BASE + '#/home'); await page.goto(BASE + '#/me');
  await page.waitForFunction(() => CT.server.info() && CT.server.info().ai, null, { timeout: 5000 }).catch(() => {});
  await page.waitForTimeout(200);
  const s4 = await page.evaluate(() => CT.store.getSettings());
  await b.close();
  await test('modeChosen: 닉네임만 저장해도 고정 안 됨, 키 없는 서버로 내려갔다가 키가 생기면 server 복구', async () => {
    assert(s1.mode === 'server' && !s1.modeChosen, 's1 ' + JSON.stringify(s1));
    assert(s2.mode === 'offline' && s2.serverDowngraded, 's2 ' + JSON.stringify(s2));
    assert(s3.mode === 'server' && !s3.serverDowngraded, 's3 ' + JSON.stringify(s3));
  });
  await test('detect 연결 실패는 캐시하지 않고 다시 확인해 server 모드로 복구', async () => {
    assert(failInfo === null, 'cached failure ' + JSON.stringify(failInfo));
    assert(s4.mode === 'server', 's4 ' + JSON.stringify(s4));
  });
}

await test('가져오기: 서버 인스턴스에서 offline(미선택) 백업을 가져오면 server로, resetAll 후에도 server', async () => {
  const b = await chromium.launch(); const page = await b.newPage();
  await page.goto(BASE);
  await page.waitForFunction(() => CT.server.info() && CT.store.getSettings().mode === 'server');
  const m1 = await page.evaluate(() => { CT.store.importAll(JSON.stringify({ app: 'chartalk', characters: CT.store.listCharacters({}), chats: [], settings: { mode: 'offline' } })); return CT.store.getSettings().mode; });
  const m2 = await page.evaluate(() => { CT.store.resetAll(); return CT.store.getSettings().mode; });
  await b.close();
  assert(m1 === 'server' && m2 === 'server', m1 + ' ' + m2);
});

await stopApp(app);

// ---------- 4) 정적 호스팅(서버 없음, 예: GitHub Pages) ----------
await test('정적 호스팅: health 요청·콘솔 오류 없음, server 모드 백업 가져오면 offline으로 보정', async () => {
  const fs = await import('node:fs');
  const html = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'));
  const ST_PORT = 18794; const hits = [];
  const st = http.createServer((req, res) => {
    hits.push(req.url);
    if (req.url === '/' || req.url.startsWith('/index.html')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(html); }
    res.writeHead(404); res.end('nf');
  });
  await new Promise(r => st.listen(ST_PORT, '127.0.0.1', r));
  const b = await chromium.launch(); const page = await b.newPage();
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await page.goto(`http://127.0.0.1:${ST_PORT}/#/me`); await page.waitForTimeout(800);
  const r = await page.evaluate(() => {
    CT.store.importAll(JSON.stringify({ app: 'chartalk', characters: CT.store.listCharacters({}), chats: [], settings: { mode: 'server', modeChosen: true } }));
    return CT.store.getSettings();
  });
  await b.close(); st.close();
  assert(!hits.some(u => /api\/health/.test(u)), 'health requested: ' + hits.join(','));
  assert(errs.length === 0, 'console errors: ' + errs.join(' | '));
  assert(r.mode === 'offline', 'mode after import ' + r.mode);
});

upstream.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

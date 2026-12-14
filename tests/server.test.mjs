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
  const r = await post({ model: 'claude-evil-model', max_tokens: 999999, temperature: 2, tools: [{ name: 'x' }], messages: [{ role: 'user', content: '안녕' }] }, '10.0.0.2');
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
  r = await fetch(BASE + 'api/anthropic/v1/messages', { method: 'POST', body: '{bad' });
  assert(r.status === 400, 'bad json ' + r.status); await r.text();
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
upstream.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

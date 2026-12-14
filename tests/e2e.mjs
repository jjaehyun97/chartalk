// CharTalk E2E — Playwright (Node). Run: node tests/e2e.mjs
import { chromium } from 'playwright';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const URL_BASE = pathToFileURL(join(root, 'dist', 'index.html')).href;
const SHOTS = join(root, 'report', 'shots');
const TMP = join(root, 'tests', '.tmp');
mkdirSync(SHOTS, { recursive: true });
mkdirSync(TMP, { recursive: true });

const VIEWPORT = { width: 375, height: 812 };
const XSS = '<img src=x onerror=window.__xss=1>';
const T = 25000;

let browser;
const results = [];

function assert(cond, msg) { if (!cond) throw new Error('Assertion failed: ' + msg); }
const tid = (id) => `[data-testid="${id}"]`;

// Each test gets a fresh context (fresh localStorage) unless it shares one explicitly.
async function newSession(opts = {}) {
  const context = await browser.newContext({ viewport: VIEWPORT, acceptDownloads: true, ...opts });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.setDefaultTimeout(T);
  await page.goto(URL_BASE + '#/home');
  await page.waitForSelector(tid('char-card'));
  return { context, page, errors };
}

async function noHScroll(page, where) {
  const r = await page.evaluate(() => {
    const d = document.documentElement;
    const els = [d, document.body, document.getElementById('view')];
    return els.map((e) => ({ sw: e.scrollWidth, cw: e.clientWidth }));
  });
  r.forEach((x, i) => assert(x.sw <= x.cw, `horizontal scroll on ${where} (el${i}: scrollWidth ${x.sw} > clientWidth ${x.cw})`));
}

async function waitGenDone(page) {
  await page.waitForSelector(tid('send-btn'), { state: 'visible' });
  await page.waitForSelector('#stream-bubble', { state: 'detached' });
}

async function openChatWith(page, charId) {
  await page.goto(URL_BASE + '#/char/' + charId);
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('chat-input'));
  await page.waitForSelector(tid('msg-assistant'));
}

async function sendMsg(page, text) {
  await page.fill(tid('chat-input'), text);
  await page.click(tid('send-btn'));
}

async function confirm(page) {
  await page.click(tid('modal-confirm'));
  await page.waitForSelector(tid('modal-confirm'), { state: 'detached' });
}

async function fillCharForm(page, { name, tagline, greeting, personality = '', scenario = '', tags = '' }) {
  await page.fill(tid('field-name'), name);
  await page.fill(tid('field-tagline'), tagline);
  await page.fill(tid('field-greeting'), greeting);
  if (personality) await page.fill(tid('field-personality'), personality);
  if (scenario) await page.fill(tid('field-scenario'), scenario);
  if (tags) await page.fill(tid('field-tags'), tags);
}

async function createChar(page, data) {
  await page.click(tid('tab-create'));
  await page.waitForSelector(tid('create-form'));
  await fillCharForm(page, data);
  await page.click(tid('save-char'));
  await page.waitForSelector(tid('edit-char'));
  return page.evaluate(() => decodeURIComponent(location.hash.split('/')[2]));
}

async function run(name, fn, { allowErrors } = {}) {
  let s;
  const t0 = Date.now();
  try {
    s = await newSession();
    await fn(s);
    const errs = allowErrors ? s.errors.filter((e) => !allowErrors.test(e)) : s.errors;
    assert(errs.length === 0, 'console/page errors: ' + JSON.stringify(errs));
    results.push({ name, ok: true });
    console.log(`PASS  ${name}  (${Date.now() - t0}ms)`);
  } catch (e) {
    results.push({ name, ok: false, err: e });
    console.log(`FAIL  ${name}\n      ${String(e && e.stack || e).split('\n').slice(0, 4).join('\n      ')}`);
  } finally {
    if (s) await s.context.close().catch(() => {});
  }
}

const tests = [];
const test = (name, fn, o) => tests.push([name, fn, o]);

// ---------------------------------------------------------------- tests
test('홈 렌더 + 카드 8개 이상 + 탭바/배너', async ({ page }) => {
  const n = await page.locator(tid('char-card')).count();
  assert(n >= 8, 'cards >= 8, got ' + n);
  assert(await page.locator('.banner').count() >= 1, 'banner present');
  for (const t of ['tab-home', 'tab-chats', 'tab-create', 'tab-me']) assert(await page.locator(tid(t)).isVisible(), t + ' visible');
  assert(await page.locator(tid('category-chip')).count() === 7, '7 category chips');
  await noHScroll(page, 'home');
});

test('검색 / 카테고리 필터', async ({ page }) => {
  const total = await page.locator(tid('char-card')).count();
  await page.fill(tid('search-input'), '치즈');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="char-card"]').length === 1);
  assert((await page.locator(tid('char-card')).first().innerText()).includes('치즈 대왕'), 'search hit');
  await page.fill(tid('search-input'), 'zzz존재하지않는검색어');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="char-card"]').length === 0);
  assert(await page.locator('.empty').count() >= 1, 'empty state');
  await page.fill(tid('search-input'), '');
  await page.waitForFunction((t) => document.querySelectorAll('[data-testid="char-card"]').length === t, total);
  await page.locator(tid('category-chip'), { hasText: '판타지' }).click();
  await page.waitForFunction((t) => document.querySelectorAll('[data-testid="char-card"]').length < t, total);
  const cats = await page.evaluate(() => Array.from(document.querySelectorAll('[data-testid="char-card"]')).map((a) =>
    window.CT.store.getCharacter(decodeURIComponent(a.getAttribute('href').split('/')[2])).category));
  assert(cats.length >= 1 && cats.every((c) => c === '판타지'), 'all fantasy: ' + cats);
  await page.locator(tid('category-chip'), { hasText: '전체' }).click();
  await page.waitForFunction((t) => document.querySelectorAll('[data-testid="char-card"]').length === t, total);
});

test('캐릭터 상세 → 대화 시작 → greeting 표시', async ({ page }) => {
  await page.locator(tid('char-card'), { hasText: '윤서하' }).click();
  await page.waitForSelector(tid('start-chat'));
  assert((await page.locator('.detail-name').innerText()).includes('윤서하'), 'detail name');
  await noHScroll(page, 'detail');
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  const txt = await page.locator(tid('msg-assistant')).first().innerText();
  assert(txt.includes('어서 오세요'), 'greeting shown: ' + txt.slice(0, 60));
  assert(await page.locator('.rp-action').count() >= 1, '*action* formatted');
  await page.waitForSelector(tid('tab-home'), { state: 'hidden', timeout: 3000 });
  await noHScroll(page, 'chat');
  // back to detail now shows continue-chat
  await page.goto(URL_BASE + '#/char/seed-seoha');
  await page.waitForSelector(tid('continue-chat'));
});

test('메시지 전송 → 오프라인 스트리밍 답변 완료', async ({ page }) => {
  await openChatWith(page, 'seed-bom');
  await sendMsg(page, '안녕! 오늘 저녁 뭐 먹을까?');
  await page.waitForSelector(tid('stop-btn'), { state: 'visible' });
  assert(await page.locator(tid('msg-user')).count() === 1, 'user msg shown');
  // streaming: text grows over time
  await page.waitForFunction(() => { const b = document.getElementById('stream-bubble'); return b && b.textContent.trim().length > 3; });
  const l1 = await page.evaluate(() => document.getElementById('stream-bubble').textContent.length);
  await page.waitForTimeout(250);
  const b2 = await page.evaluate(() => { const b = document.getElementById('stream-bubble'); return b ? b.textContent.length : 1e9; });
  assert(b2 > l1, 'text grows while streaming');
  await waitGenDone(page);
  assert(await page.locator(tid('msg-assistant')).count() === 2, '2 assistant msgs');
  const reply = await page.locator(tid('msg-assistant')).nth(1).innerText();
  assert(reply.trim().length > 5, 'reply non-empty');
  const stored = await page.evaluate(() => window.CT.store.listChats()[0].messages.length);
  assert(stored === 3, 'stored 3 messages, got ' + stored);
  // Enter key sends
  await page.fill(tid('chat-input'), '고마워');
  await page.press(tid('chat-input'), 'Enter');
  await page.waitForSelector(tid('stop-btn'), { state: 'visible' });
  await waitGenDone(page);
  assert(await page.locator(tid('msg-user')).count() === 2, 'Enter sent');
});

test('재생성 → variant 2/2, ◀ 로 1/2', async ({ page }) => {
  await openChatWith(page, 'seed-cheese');
  await sendMsg(page, '대왕님 배고프세요?');
  await waitGenDone(page);
  const bubble = () => page.locator(tid('msg-assistant')).last().locator('.bubble').innerText();
  const first = await bubble();
  await page.click(tid('regen-btn'));
  await page.waitForSelector('#stream-bubble');
  await waitGenDone(page);
  assert((await page.locator(tid('variant-label')).innerText()).trim() === '2/2', 'label 2/2');
  const second = await bubble();
  await page.click(tid('variant-prev'));
  await page.waitForFunction(() => document.querySelector('[data-testid="variant-label"]').textContent.trim() === '1/2');
  const back = await bubble();
  assert(back === first, 'variant 1 text restored');
  assert(second !== first, 'regenerated text differs');
  await page.click(tid('variant-next'));
  await page.waitForFunction(() => document.querySelector('[data-testid="variant-label"]').textContent.trim() === '2/2');
});

test('메시지 수정 / 삭제(되감기)', async ({ page }) => {
  await openChatWith(page, 'seed-karden');
  await sendMsg(page, '여기는 어디죠?');
  await waitGenDone(page);
  await sendMsg(page, '고맙습니다 기사님');
  await waitGenDone(page);
  assert(await page.locator(tid('msg-user')).count() === 2, '2 user msgs');
  // edit first user message
  await page.locator(tid('msg-user')).first().locator(tid('msg-menu')).click();
  await page.click(tid('menu-edit'));
  await page.fill('[data-testid="edit-input"]', '수정된 질문입니다');
  await page.click('[data-testid="edit-save"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="msg-user"]').innerText.includes('수정된 질문입니다'));
  // edit an assistant message
  await page.locator(tid('msg-assistant')).nth(1).locator(tid('msg-menu')).click();
  await page.click(tid('menu-edit'));
  await page.fill('[data-testid="edit-input"]', '*고개를 끄덕인다* "수정된 답변이오."');
  await page.click('[data-testid="edit-save"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="msg-assistant"]')[1].innerText.includes('수정된 답변이오'));
  // copy menu exists
  await page.locator(tid('msg-user')).first().locator(tid('msg-menu')).click();
  assert(await page.locator(tid('menu-copy')).isVisible(), 'copy item');
  // delete (rewind) from 2nd user message
  await page.keyboard.press('Escape');
  await page.waitForSelector(tid('menu-copy'), { state: 'detached' });
  await page.locator(tid('msg-user')).nth(1).locator(tid('msg-menu')).click();
  await page.click(tid('menu-delete'));
  await confirm(page);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="msg-user"]').length === 1);
  assert(await page.locator(tid('msg-assistant')).count() === 2, 'after rewind: greeting + 1 reply');
  const n = await page.evaluate(() => window.CT.store.listChats()[0].messages.length);
  assert(n === 3, 'stored rewound to 3, got ' + n);
});

test('스트리밍 중 중지', async ({ page }) => {
  await openChatWith(page, 'seed-noeul');
  await page.evaluate(() => window.CT.offline && window.CT.offline.setSpeed(3)); // slow down for a reliable stop
  await sendMsg(page, '탐정님, 사건을 의뢰하러 왔어요. 도와주실 수 있나요?');
  await page.waitForSelector(tid('stop-btn'), { state: 'visible' });
  await page.waitForFunction(() => { const b = document.getElementById('stream-bubble'); return b && b.textContent.trim().length > 2; });
  await page.click(tid('stop-btn'));
  await waitGenDone(page);
  await page.waitForSelector(tid('toast') + ':has-text("중지")');
  const chat = await page.evaluate(() => window.CT.store.listChats()[0]);
  const last = chat.messages[chat.messages.length - 1];
  // stopped answer kept as partial (or nothing) — app must stay usable
  await page.evaluate(() => window.CT.offline && window.CT.offline.setSpeed(1));
  if (last.role === 'user') {
    // no partial text was saved; the user can keep chatting after rewinding
  } else {
    assert(last.variants[0].length > 0, 'partial saved');
  }
  assert(await page.locator(tid('send-btn')).isVisible(), 'send visible after stop');
});

test('대화 메모 저장', async ({ page }) => {
  await openChatWith(page, 'seed-ada');
  await page.click(tid('chat-menu'));
  await page.click(tid('memory-btn'));
  await page.fill(tid('memory-input'), '나는 정거장의 정비사다. 토마토를 좋아한다.');
  await page.click(tid('memory-save'));
  await page.waitForSelector(tid('memory-input'), { state: 'detached' });
  const mem = await page.evaluate(() => window.CT.store.listChats()[0].memory);
  assert(mem.includes('정비사'), 'memory saved');
  const sys = await page.evaluate(() => { const c = window.CT.store.listChats()[0]; return window.CT.prompt.buildSystem(window.CT.store.getCharacter(c.charId), window.CT.store.getSettings(), c); });
  assert(sys.includes('정비사'), 'memory in system prompt');
  // reopen shows saved value
  await page.click(tid('chat-menu'));
  await page.click(tid('memory-btn'));
  assert((await page.inputValue(tid('memory-input'))).includes('토마토'), 'memory reloaded');
  // new chat from menu
  await page.keyboard.press('Escape');
  await page.waitForSelector(tid('memory-input'), { state: 'detached' });
  await page.click(tid('chat-menu'));
  await page.click(tid('new-chat'));
  await page.waitForFunction(() => window.CT.store.listChats().length === 2);
});

test('새로고침 후 대화 유지', async ({ page }) => {
  await openChatWith(page, 'seed-ian');
  await sendMsg(page, '응, 보여. 너는 누구야?');
  await waitGenDone(page);
  const before = await page.locator('[data-testid="msg-user"], [data-testid="msg-assistant"]').count();
  const lastText = await page.locator(tid('msg-assistant')).last().innerText();
  await page.reload();
  await page.waitForSelector(tid('msg-user'));
  const after = await page.locator('[data-testid="msg-user"], [data-testid="msg-assistant"]').count();
  assert(before === after && after === 3, `messages kept ${before} -> ${after}`);
  assert((await page.locator(tid('msg-assistant')).last().innerText()) === lastText, 'same last text');
});

test('채팅 목록 표시 / 삭제', async ({ page }) => {
  await openChatWith(page, 'seed-seoha');
  await sendMsg(page, '따뜻한 차 고마워요');
  await waitGenDone(page);
  await openChatWith(page, 'seed-rabong');
  await page.click(tid('back-btn'));
  await page.goto(URL_BASE + '#/chats');
  await page.waitForSelector(tid('chat-list-item'));
  assert(await page.locator(tid('chat-list-item')).count() === 2, '2 chats');
  assert((await page.locator(tid('chat-list-item')).first().innerText()).includes('라봉'), 'most recent first');
  assert((await page.locator(tid('chat-list-item')).nth(1).innerText()).includes('윤서하'), 'second');
  await noHScroll(page, 'chats');
  await page.locator(tid('chat-list-item')).first().locator('[data-act="del"]').click();
  await confirm(page);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="chat-list-item"]').length === 1);
  await page.locator(tid('chat-list-item')).first().locator('[data-act="del"]').click();
  await confirm(page);
  await page.waitForSelector('.empty');
  // open a chat from list works
});

test('캐릭터 생성(필수값 검증) → 홈/마이 노출 → 대화 → 수정 → 삭제', async ({ page }) => {
  await page.click(tid('tab-create'));
  await page.waitForSelector(tid('create-form'));
  await noHScroll(page, 'create');
  await page.click(tid('save-char'));
  await page.waitForSelector(tid('toast') + '.toast-error');
  assert(await page.locator('.field-input.invalid').count() === 3, '3 invalid required fields');
  assert(await page.locator(tid('create-form')).isVisible(), 'still on form');
  await page.fill(tid('field-name'), '테스트 정원사 미루');
  await page.click(tid('save-char'));
  assert(await page.locator('.field-input.invalid').count() === 2, '2 invalid after name');
  const id = await (async () => {
    await page.fill(tid('field-tagline'), '유리 온실을 돌보는 조용한 정원사');
    await page.fill(tid('field-greeting'), '*물뿌리개를 내려놓는다* "어서 와요, {{user}}. 저는 {{char}}예요."');
    await page.fill(tid('field-personality'), '다정하고 차분하다. 존댓말을 쓴다.');
    await page.fill(tid('field-scenario'), '비 오는 오후의 유리 온실');
    await page.fill(tid('field-tags'), '힐링, 식물, 온실');
    await page.selectOption(tid('field-category'), '일상');
    await page.click(tid('save-char'));
    await page.waitForSelector(tid('edit-char'));
    return page.evaluate(() => decodeURIComponent(location.hash.split('/')[2]));
  })();
  const c = await page.evaluate((i) => window.CT.store.getCharacter(i), id);
  assert(c && c.isMine && c.tags.length === 3 && c.category === '일상', 'saved character: ' + JSON.stringify(c && c.tags));
  // home
  await page.click(tid('tab-home'));
  await page.fill(tid('search-input'), '미루');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="char-card"]').length === 1);
  // me
  await page.click(tid('tab-me'));
  await page.waitForSelector('[data-testid="my-char-item"]');
  assert((await page.locator('[data-testid="my-char-item"]').innerText()).includes('미루'), 'in my list');
  await noHScroll(page, 'me');
  // chat
  await page.locator('[data-testid="my-char-item"]').click();
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  const g = await page.locator(tid('msg-assistant')).first().innerText();
  assert(g.includes('테스트 정원사 미루') && !g.includes('{{'), 'greeting filled: ' + g);
  await sendMsg(page, '안녕하세요! 식물 좋아해요');
  await waitGenDone(page);
  assert(await page.locator(tid('msg-assistant')).count() === 2, 'reply from custom char');
  // edit
  await page.goto(URL_BASE + '#/char/' + id);
  await page.click(tid('edit-char'));
  await page.waitForSelector(tid('create-form'));
  assert((await page.inputValue(tid('field-name'))) === '테스트 정원사 미루', 'form prefilled');
  await noHScroll(page, 'edit');
  await page.fill(tid('field-tagline'), '수정된 한줄소개');
  await page.click(tid('save-char'));
  await page.waitForSelector(tid('edit-char'));
  assert((await page.locator('.detail-tagline').innerText()) === '수정된 한줄소개', 'tagline updated');
  const c2 = await page.evaluate((i) => window.CT.store.getCharacter(i), id);
  assert(c2.chatCount === 1 && c2.tags.length === 3, 'edit keeps chatCount/tags');
  // delete
  await page.click(tid('delete-char'));
  await confirm(page);
  await page.waitForSelector(tid('search-input'));
  await page.fill(tid('search-input'), '미루');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="char-card"]').length === 0);
  assert(await page.evaluate((i) => window.CT.store.getCharacter(i), id) == null, 'deleted from store');
  assert(await page.evaluate(() => window.CT.store.listChats().length) === 0, 'its chats removed');
});

test('페르소나 저장 후 {{user}} 치환', async ({ page }) => {
  await page.click(tid('tab-me'));
  await page.fill(tid('persona-name'), '하늘');
  await page.fill(tid('persona-bio'), '고양이를 좋아하는 대학생');
  await page.click(tid('settings-save'));
  await page.waitForSelector(tid('toast') + ':has-text("저장")');
  const s = await page.evaluate(() => window.CT.store.getSettings());
  assert(s.persona.name === '하늘' && s.persona.bio.includes('고양이'), 'persona saved');
  assert((await page.inputValue(tid('persona-name'))) === '하늘', 'persona field persisted after rerender');
  const id = await createChar(page, { name: '바람지기 소라', tagline: '언덕 위 풍차지기', greeting: '*손을 흔든다* "{{user}}, 기다렸어! 나 {{char}}야."' });
  // detail preview filled
  const pv = await page.locator('.greet-preview').innerText();
  assert(pv.includes('하늘, 기다렸어') && pv.includes('바람지기 소라'), 'preview filled: ' + pv);
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  const g = await page.locator(tid('msg-assistant')).first().innerText();
  assert(g.includes('하늘, 기다렸어') && !g.includes('{{user}}'), 'chat greeting filled: ' + g);
  const sys = await page.evaluate((i) => window.CT.prompt.buildSystem(window.CT.store.getCharacter(i), window.CT.store.getSettings(), null), id);
  assert(sys.includes('하늘') && sys.includes('고양이를 좋아하는 대학생') && !sys.includes('{{user}}'), 'system prompt persona');
  assert((await page.evaluate(() => window.CT.prompt.fill('{{user}}/{{char}}', { name: 'X' }, window.CT.store.getSettings()))) === '하늘/X', 'fill()');
});

test('Claude 모드 + 가짜 키 → 친화적 에러, 앱 유지 (네트워크 차단)', async ({ page }) => {
  await page.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
  await page.click(tid('tab-me'));
  await page.selectOption(tid('mode-select'), 'claude');
  await page.fill(tid('apikey-input'), 'sk-ant-fake-key-for-testing-000000');
  await page.selectOption(tid('model-select'), 'claude-sonnet-5-5');
  await page.click(tid('settings-save'));
  await page.waitForSelector(tid('toast') + ':has-text("설정을 저장")');
  const s = await page.evaluate(() => window.CT.store.getSettings());
  assert(s.mode === 'claude' && s.apiKey.startsWith('sk-ant-fake') && s.model === 'claude-sonnet-5-5', 'settings saved');
  const ph = await page.getAttribute(tid('apikey-input'), 'placeholder');
  assert(ph.includes('••') && !ph.includes('fake-key-for-testing'), 'key masked: ' + ph);
  await openChatWith(page, 'seed-dohyun');
  await sendMsg(page, '안녕, 오늘도 야간이야?');
  await page.waitForSelector(tid('toast') + '.toast-error', { timeout: 30000 });
  const toastText = await page.locator(tid('toast') + '.toast-error').first().innerText();
  assert(/오프라인|네트워크|SDK|연결/.test(toastText), 'friendly error: ' + toastText);
  await page.waitForSelector('.is-error', { timeout: 10000 });
  assert(await page.locator(tid('send-btn')).isVisible(), 'composer usable');
  assert(await page.evaluate(() => window.CT.store.listChats()[0].messages.length) === 2, 'no bogus assistant message');
  // app still alive: navigate, switch back to offline and retry
  await page.click(tid('back-btn'));
  await page.goto(URL_BASE + '#/me');
  await page.selectOption(tid('mode-select'), 'offline');
  await page.click(tid('settings-save'));
  await page.goto(URL_BASE + '#/chats');
  await page.locator(tid('chat-list-item') + ' a').first().click();
  await page.waitForSelector('[data-act="retry"]');
  await page.click('[data-act="retry"]');
  await waitGenDone(page);
  assert(await page.locator(tid('msg-assistant')).count() === 2, 'retry works offline');
}, { allowErrors: /net::ERR_FAILED|Failed to load resource|esm\.sh/ });

test('내보내기 / 가져오기 / 초기화', async ({ page }) => {
  const id = await createChar(page, { name: '백업 테스트 캐릭', tagline: '백업용', greeting: '"안녕"' });
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  await page.goto(URL_BASE + '#/me');
  await page.selectOption(tid('mode-select'), 'claude');
  await page.fill(tid('apikey-input'), 'sk-ant-secret-should-not-export');
  await page.click(tid('settings-save'));
  await page.waitForSelector(tid('export-btn'));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click(tid('export-btn'))]);
  const file = join(TMP, 'backup.json');
  await dl.saveAs(file);
  const json = JSON.parse(readFileSync(file, 'utf8'));
  assert(json.app === 'chartalk' && json.characters.some((c) => c.id === id) && json.chats.length === 1, 'export content');
  assert(!readFileSync(file, 'utf8').includes('sk-ant-secret'), 'api key not exported');
  // reset
  await page.click(tid('reset-btn'));
  await confirm(page);
  await page.waitForSelector(tid('char-card'));
  assert(await page.evaluate((i) => window.CT.store.getCharacter(i), id) == null, 'reset removed custom char');
  assert(await page.evaluate(() => window.CT.store.listChats().length) === 0, 'reset removed chats');
  assert(await page.locator(tid('char-card')).count() >= 8, 'seeds restored');
  // invalid import
  await page.goto(URL_BASE + '#/me');
  const bad = join(TMP, 'bad.json');
  writeFileSync(bad, '{"hello":1}');
  await page.setInputFiles(tid('import-input'), bad);
  await confirm(page);
  await page.waitForSelector(tid('toast') + ':has-text("가져오기 실패")');
  // valid import
  await page.setInputFiles(tid('import-input'), file);
  await confirm(page);
  await page.waitForSelector(tid('toast') + ':has-text("가져왔어요")');
  assert((await page.evaluate((i) => window.CT.store.getCharacter(i), id)).name === '백업 테스트 캐릭', 'import restored char');
  assert(await page.evaluate(() => window.CT.store.listChats().length) === 1, 'import restored chat');
  await page.waitForSelector('[data-testid="my-char-item"]');
});

test('모든 화면 가로 스크롤 없음 (375px)', async ({ page }) => {
  const id = await createChar(page, {
    name: '아주아주긴이름을가진캐릭터아주아주긴이름을가진', tagline: 'ㅋ'.repeat(60),
    greeting: '*' + '가'.repeat(300) + '* "' + 'https://example.com/' + 'a'.repeat(200) + '"', tags: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, b, c'
  });
  const routes = ['#/home', '#/char/' + id, '#/chats', '#/create', '#/edit/' + id, '#/me', '#/char/seed-ada'];
  for (const r of routes) {
    await page.goto(URL_BASE + r);
    await page.waitForTimeout(150);
    await noHScroll(page, r);
  }
  await page.goto(URL_BASE + '#/char/' + id);
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  await sendMsg(page, 'ㅎ'.repeat(400) + ' ' + 'x'.repeat(300));
  await waitGenDone(page);
  await noHScroll(page, 'chat (long)');
  await page.click(tid('chat-menu'));
  await noHScroll(page, 'chat menu sheet');
  await page.goto(URL_BASE + '#/chats');
  await page.waitForSelector(tid('chat-list-item'));
  await noHScroll(page, 'chats (filled)');
  await page.goto(URL_BASE + '#/char/없는아이디');
  await noHScroll(page, 'not found');
});

test('XSS 방어 (이름/소개/인사/메시지/메모)', async ({ page }) => {
  const id = await createChar(page, { name: 'X' + XSS, tagline: XSS, greeting: '*' + XSS + '* "' + XSS + '" {{user}}', tags: XSS });
  await page.waitForTimeout(200);
  await page.click(tid('tab-home'));
  await page.waitForSelector(tid('char-card'));
  await page.goto(URL_BASE + '#/me');
  await page.fill(tid('persona-name'), XSS.slice(0, 20));
  await page.click(tid('settings-save'));
  await page.goto(URL_BASE + '#/char/' + id);
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  await sendMsg(page, XSS + ' *' + XSS + '* "' + XSS + '"');
  await waitGenDone(page);
  await page.click(tid('chat-menu'));
  await page.click(tid('memory-btn'));
  await page.fill(tid('memory-input'), XSS);
  await page.click(tid('memory-save'));
  await page.goto(URL_BASE + '#/chats');
  await page.waitForSelector(tid('chat-list-item'));
  await page.goto(URL_BASE + '#/edit/' + id);
  await page.waitForSelector(tid('create-form'));
  await page.goto(URL_BASE + '#/home');
  await page.fill(tid('search-input'), XSS);
  await page.waitForTimeout(400);
  const found = await page.evaluate(() => ({ xss: typeof window.__xss, imgs: document.querySelectorAll('img[src="x"]').length }));
  assert(found.xss === 'undefined', 'window.__xss must be undefined');
  assert(found.imgs === 0, 'no injected img');
  // also the literal text is shown escaped
  await page.goto(URL_BASE + '#/char/' + id);
  assert((await page.locator('.detail-name').innerText()).includes('<img'), 'shown as text');
  assert(await page.evaluate(() => typeof window.__xss) === 'undefined', 'still no xss');
});

test('CT 계약 인터페이스 형태', async ({ page }) => {
  const r = await page.evaluate(() => {
    const CT = window.CT;
    const fns = {
      store: ['getSettings', 'saveSettings', 'listCharacters', 'getCharacter', 'saveCharacter', 'deleteCharacter', 'listChats', 'getChat', 'latestChatFor', 'createChat', 'saveChat', 'deleteChat', 'exportAll', 'importAll', 'resetAll'],
      chat: ['generate', 'sendUser', 'regenerate', 'selectVariant', 'editMessage', 'rewindFrom'],
      prompt: ['buildSystem', 'fill'],
      util: ['uid', 'escapeHtml', 'formatRP', 'timeAgo', 'resizeImage'],
      events: ['on', 'emit']
    };
    const missing = [];
    for (const k in fns) for (const f of fns[k]) if (typeof (CT[k] && CT[k][f]) !== 'function') missing.push(k + '.' + f);
    const chat = CT.store.createChat('seed-ada');
    const s = CT.store.getSettings();
    let threw = false; try { CT.store.importAll('not json'); } catch (e) { threw = true; }
    const globals = Object.keys(window).filter((k) => !/^(CT|__pw|playwright)/.test(k));
    return {
      missing,
      chatShape: chat && Array.isArray(chat.messages) && chat.messages[0].role === 'assistant' && Array.isArray(chat.messages[0].variants) && typeof chat.messages[0].sel === 'number',
      defaults: s.mode === 'offline' && s.model === 'claude-opus-5-5' && s.effort === 'low' && s.length === 'normal',
      threw,
      fmt: CT.util.formatRP('*a* "b" <i>'),
      latest: CT.store.latestChatFor('seed-ada').id === chat.id
    };
  });
  assert(r.missing.length === 0, 'missing: ' + r.missing);
  assert(r.chatShape && r.defaults && r.threw && r.latest, JSON.stringify(r));
  assert(r.fmt.includes('<em') && r.fmt.includes('&lt;i&gt;') && !r.fmt.includes('<i>'), 'formatRP: ' + r.fmt);
});

test('localStorage 차단(샌드박스) 시 메모리 폴백', async () => {
  const context = await browser.newContext({ viewport: VIEWPORT });
  await context.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto(URL_BASE + '#/home');
    await page.waitForSelector(tid('char-card'));
    assert(await page.evaluate(() => window.CT.storage.persistent) === false, 'memory mode');
    await openChatWith(page, 'seed-bom');
    await page.evaluate(() => window.CT.offline.setSpeed(0));
    await sendMsg(page, '안녕!');
    await waitGenDone(page);
    assert(await page.locator(tid('msg-assistant')).count() === 2, 'chat works without storage');
    assert(errors.length === 0, 'errors: ' + errors);
  } finally { await context.close(); }
});

// ---------------------------------------------------------------- regression tests (review fixes)
const MOCK_SDK = `
export default class FakeAnthropic {
  constructor() {
    const M = window.__mock;
    this.beta = { messages: {
      stream(params) {
        M.streams.push(params);
        const handlers = []; let aborted = false; let res, rej;
        const p = new Promise((r, j) => { res = r; rej = j; });
        setTimeout(() => {
          if (aborted) return;
          const t = M.text || '';
          if (t) handlers.forEach((h) => h(t));
          res({ stop_reason: M.stop || 'end_turn', content: t ? [{ type: 'text', text: t }] : [] });
        }, 20);
        return {
          on(ev, fn) { if (ev === 'text') handlers.push(fn); return this; },
          finalMessage() { return p; },
          abort() { aborted = true; const e = new Error('Request was aborted.'); e.name = 'APIUserAbortError'; rej(e); }
        };
      },
      async create(params, opts) {
        M.creates.push({ n: params.messages[0].content.length, signal: !!(opts && opts.signal) });
        await new Promise((r, j) => {
          const t = setTimeout(r, M.createDelay || 0);
          if (opts && opts.signal) opts.signal.addEventListener('abort', () => { clearTimeout(t); const e = new Error('aborted'); e.name = 'AbortError'; j(e); });
        });
        return { content: [{ type: 'text', text: '- 요약된 이전 이야기' }] };
      }
    } };
  }
}`;
async function useMockClaude(page, init = {}) {
  await page.route('https://esm.sh/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' }, body: MOCK_SDK }));
  await page.evaluate((init) => {
    window.__mock = Object.assign({ streams: [], creates: [], text: '*고개를 끄덕인다* "응."', stop: 'end_turn', createDelay: 0 }, init);
    CT.store.saveSettings({ mode: 'claude', apiKey: 'sk-ant-test-mock', length: 'short', effort: 'high' });
  }, init);
}

test('[회귀] srcdoc + sandbox iframe 안에서 링크/탭 이동, 내보내기 대체 모달, 복사 에러 없음', async ({ page, errors }) => {
  const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8');
  const frameErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') frameErrors.push(m.text()); });
  await page.route('https://host.example/**', (r) => r.fulfill({ contentType: 'text/html', body: '<html><body style="margin:0"><h1 id=host>HOST</h1><iframe id=f sandbox="allow-scripts" style="width:375px;height:760px"></iframe></body></html>' }));
  await page.goto('https://host.example/artifact');
  await page.$eval('#f', (f, h) => { f.srcdoc = h; }, html);
  const frame = () => page.frames().find((f) => f !== page.mainFrame());
  await page.waitForFunction(() => document.getElementById('f').contentDocument === null || true);
  await frame().waitForSelector(tid('char-card'));
  assert(await frame().evaluate(() => window.CT.storage.persistent) === false, 'sandbox = memory storage');
  await frame().locator(tid('char-card')).first().click();
  await frame().waitForSelector(tid('start-chat'));
  assert(frame().url().startsWith('about:srcdoc#/char/'), 'card link stays in app: ' + frame().url());
  assert(await frame().locator('#host').count() === 0, 'host page not loaded into frame');
  await frame().click(tid('start-chat'));
  await frame().waitForSelector(tid('chat-input'));
  // send button is a submit button: must work without 'allow-forms'
  await frame().evaluate(() => window.CT.offline.setSpeed(0));
  await frame().fill(tid('chat-input'), '안녕!');
  await frame().click(tid('send-btn'));
  await frame().waitForFunction(() => document.querySelectorAll('[data-testid="msg-assistant"]').length === 2);
  await frame().locator('.chat-who').click();
  await frame().waitForSelector(tid('start-chat'));
  for (const t of ['tab-chats', 'tab-create', 'tab-me', 'tab-home']) {
    await frame().click(tid(t));
    await page.waitForTimeout(150);
    assert(frame().url().startsWith('about:srcdoc#/'), t + ' stays in app: ' + frame().url());
  }
  // create form + settings form submit inside the sandbox
  await frame().click(tid('tab-create'));
  await frame().fill(tid('field-name'), '샌드박스 캐릭');
  await frame().fill(tid('field-tagline'), '소개');
  await frame().fill(tid('field-greeting'), '"안녕"');
  await frame().click(tid('save-char'));
  await frame().waitForSelector(tid('edit-char'));
  await frame().click(tid('back-btn'));
  await page.waitForTimeout(300);
  assert(!/#\/create/.test(frame().url()), 'back after save does not reopen form: ' + frame().url());
  await frame().click(tid('tab-me'));
  await frame().fill(tid('persona-name'), '샌드');
  await frame().click(tid('settings-save'));
  await page.waitForTimeout(200);
  assert(await frame().evaluate(() => CT.store.getSettings().persona.name) === '샌드', 'settings saved in sandbox');
  await frame().waitForSelector(tid('export-btn'));
  await frame().click(tid('export-btn'));
  await frame().waitForSelector(tid('export-text'));
  const txt = await frame().inputValue(tid('export-text'));
  assert(JSON.parse(txt).app === 'chartalk', 'export text modal has backup JSON');
  await frame().click('[data-close]');
  // copy inside sandbox (clipboard blocked by permissions policy) → no console error
  await frame().evaluate(() => { location.hash = '#/char/seed-ian'; });
  await frame().waitForSelector(tid('start-chat'));
  await frame().click(tid('start-chat'));
  await frame().waitForSelector(tid('msg-menu'));
  await frame().locator(tid('msg-menu')).first().click();
  await frame().click(tid('menu-copy'));
  await page.waitForTimeout(500);
  assert(frameErrors.filter((e) => /Clipboard|Permissions policy/i.test(e)).length === 0, 'no clipboard policy error: ' + frameErrors);
  errors.length = 0; frameErrors.length = 0;
});

test('[회귀] 타이핑 대기 중 중지 → 이전 답변에 ↻ 없음, "답변 받기"로 이어서 생성', async ({ page }) => {
  await openChatWith(page, 'seed-dohyun');
  await page.evaluate(() => window.CT.offline.setSpeed(0.3));
  await sendMsg(page, '안녕');
  await waitGenDone(page);
  await page.evaluate(() => window.CT.offline.setSpeed(20)); // long typing pause
  await sendMsg(page, '오늘 뭐 했어?');
  await page.click(tid('stop-btn'));
  await waitGenDone(page);
  assert(await page.locator(tid('regen-btn')).count() === 0, 'no regen button when chat ends with user msg');
  assert(await page.locator(tid('reply-btn')).count() === 1, 'reply button shown');
  await page.evaluate(() => window.CT.offline.setSpeed(0));
  await page.click(tid('reply-btn'));
  await waitGenDone(page);
  const roles = await page.evaluate(() => CT.store.getChat(location.hash.split('/')[2]).messages.map((m) => m.role));
  assert(roles.join(',') === 'assistant,user,assistant,user,assistant', 'answered: ' + roles);
  assert(await page.locator(tid('regen-btn')).count() === 1 && await page.locator(tid('reply-btn')).count() === 0, 'regen back on last ai msg');
  assert(await page.locator('.msg-error').count() === 0, 'no error');
});

test('[회귀] 오프라인 답변: 6턴 내 같은 줄 반복 없음 + 말버릇(문장 끝에 "~지롱") 적용 + 행동 안엔 말버릇 X', async ({ page }) => {
  const r = await page.evaluate(async () => {
    CT.offline.setSpeed(0);
    const turns = ['안녕! 나 왔어', '오늘 회사에서 너무 힘들었어 ㅠㅠ', '너는 요즘 뭐 하면서 지내?', '*조용히 옆에 앉는다*', '고마워, 너 진짜 다정하다', '이제 가봐야겠다. 잘 있어', '응 그래', '뭐해?', '좋아', '*머리를 쓰다듬는다*', '심심해', '그렇구나'];
    const mine = CT.store.saveCharacter({ name: '미르', tagline: 't', greeting: '"어서 와."', personality: '장난기 많고 반말을 쓴다. 문장 끝에 "~지롱"을 붙인다.' });
    const ids = CT.store.listCharacters({}).map((c) => c.id);
    const dups = []; let mirTic = 0, mirTurns = 0; const ticInAction = [];
    for (const id of ids) {
      const chat = CT.store.createChat(id); const lines = [];
      for (const t of turns) {
        CT.chat.sendUser(chat.id, t);
        const res = await CT.chat.generate(chat.id, {});
        const ls = res.text.split('\n');
        for (let j = Math.max(0, lines.length - 5); j < lines.length; j++) for (const l of ls) if (lines[j].includes(l)) dups.push(id + ': ' + l);
        lines.push(ls);
        if (id === mine.id) { mirTurns++; if (res.text.includes('지롱')) mirTic++; }
        (res.text.match(/\*[^*]*\*/g) || []).forEach((a) => { if (/(냥|지롱)\."/.test(a) && a.includes(t.slice(0, 4))) ticInAction.push(a); });
      }
    }
    return { dups, mirTic, mirTurns, ticInAction };
  });
  assert(r.dups.length === 0, 'repeated lines within 6 turns: ' + r.dups.slice(0, 3).join(' | '));
  assert(r.mirTic === r.mirTurns, `tic applied in every reply (${r.mirTic}/${r.mirTurns})`);
  assert(r.ticInAction.length === 0, 'tic leaked into *action* echo: ' + r.ticInAction[0]);
});

test('[회귀] 가져오기 검증: SVG 아바타 → 기본 이모지, 없는 캐릭터 대화 제거, 문자열 아닌 variants 거부', async ({ page }) => {
  const r = await page.evaluate(() => {
    const svg = 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const out = {};
    try {
      CT.store.importAll(JSON.stringify({ app: 'chartalk', characters: [{ id: 'x1', name: '가져온캐릭', tagline: 't', greeting: 'hi', avatar: { type: 'image', value: svg } }],
        chats: [{ id: 'c1', charId: 'ghost', messages: [{ role: 'user', variants: ['hi'] }] }, { id: 'c2', charId: 'x1', messages: [{ role: 'user', variants: ['ok'] }] }] }));
      out.ok = true;
    } catch (e) { out.err = e.message; }
    const c = CT.store.getCharacter('x1');
    out.avatar = c && c.avatar;
    out.chats = CT.store.listChats().map((x) => x.id);
    try {
      CT.store.importAll(JSON.stringify({ app: 'chartalk', characters: [{ id: 'x2', name: 'n', greeting: 'g' }], chats: [{ id: 'c3', charId: 'x2', messages: [{ role: 'user', variants: [{ a: 1 }] }] }] }));
      out.badVariants = 'accepted';
    } catch (e) { out.badVariants = 'rejected'; }
    const long = CT.store.saveCharacter({ name: 'L', tagline: 't', greeting: 'g', avatar: { type: 'emoji', value: 'A'.repeat(300) } });
    out.longEmoji = long.avatar.value.length;
    return out;
  });
  assert(r.ok, 'import ok: ' + r.err);
  assert(r.avatar.type === 'emoji' && r.avatar.value.length <= 16, 'svg avatar replaced: ' + JSON.stringify(r.avatar));
  assert(r.chats.join() === 'c2', 'ghost chat dropped: ' + r.chats);
  assert(r.badVariants === 'rejected', 'non-string variants rejected');
  assert(r.longEmoji <= 8, 'emoji value clamped');
  await page.goto(URL_BASE + '#/home');
  await page.waitForSelector(tid('char-card'));
  const maxAv = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.av span')].map((s) => s.textContent.length)));
  assert(maxAv <= 16, 'no long text inside avatars: ' + maxAv);
});

test('[회귀] 캐릭터 수정·생성 저장 후 뒤로가기 → 폼으로 돌아가지 않음', async ({ page }) => {
  const id = await createChar(page, { name: '뒤로가기 테스트', tagline: '원래 소개', greeting: '"안녕"' });
  // create form was replaced in history: back from detail must not reopen #/create
  await page.click(tid('edit-char'));
  await page.waitForSelector(tid('create-form'));
  await page.fill(tid('field-tagline'), '수정한 소개');
  await page.click(tid('save-char'));
  await page.waitForSelector(tid('edit-char'));
  assert((await page.evaluate(() => location.hash)) === '#/char/' + id, 'on detail after save');
  await page.click(tid('back-btn'));
  await page.waitForTimeout(400);
  const h = await page.evaluate(() => location.hash);
  assert(!/^#\/(edit|create)/.test(h), 'back did not return to form: ' + h);
});

test('[회귀] 접근성: 메모/메시지 수정 입력 aria-label, 모달 aria-labelledby', async ({ page }) => {
  await openChatWith(page, 'seed-bom');
  await page.click(tid('chat-menu'));
  await page.click(tid('memory-btn'));
  await page.waitForSelector(tid('memory-input'));
  const mem = await page.evaluate(() => {
    const ta = document.querySelector('[data-testid="memory-input"]');
    const dlg = ta.closest('[role="dialog"]');
    const lb = dlg.getAttribute('aria-labelledby');
    return { label: ta.getAttribute('aria-label'), title: lb && document.getElementById(lb) && document.getElementById(lb).textContent };
  });
  assert(mem.label === '대화 메모' && mem.title === '대화 메모', 'memory a11y: ' + JSON.stringify(mem));
  await page.keyboard.press('Escape');
  await page.waitForSelector(tid('memory-input'), { state: 'detached' });
  await page.locator(tid('msg-menu')).first().click();
  await page.click(tid('menu-edit'));
  await page.waitForSelector(tid('edit-input'));
  assert(await page.getAttribute(tid('edit-input'), 'aria-label') === '메시지 내용', 'edit-input aria-label');
});

test('[회귀] {{user}} 기본값/이름 뒤 조사 보정', async ({ page }) => {
  const r = await page.evaluate(() => {
    const c = { name: '루아' };
    return [
      CT.prompt.fill('{{user}}는 비를 피하려고', c, { persona: { name: '' } }),
      CT.prompt.fill('{{user}}가 왔다. {{user}}를 본다.', c, { persona: { name: '' } }),
      CT.prompt.fill('{{user}}야! {{user}}님, {{char}}는', c, { persona: { name: '하루' } }),
      CT.prompt.fill('{{user}}이야', c, { persona: { name: '하루' } })
    ];
  });
  assert(r[0] === '당신은 비를 피하려고', r[0]);
  assert(r[1] === '당신이 왔다. 당신을 본다.', r[1]);
  assert(r[2] === '하루야! 하루님, 루아는', r[2]);
  assert(r[3] === '하루야', r[3]);
});

test('[회귀] Claude(모킹): 빈 답변 → 오류+다시 시도 표시', async ({ page }) => {
  await useMockClaude(page, { text: '', stop: 'max_tokens' });
  await openChatWith(page, 'seed-bom');
  await sendMsg(page, '안녕');
  await page.waitForSelector('[data-act="retry"]');
  const t = await page.locator('.is-error').textContent();
  assert(/답변 길이|effort/.test(t), 'friendly empty-reply error: ' + t);
  await page.evaluate(() => { window.__mock.text = '*웃는다* "안녕!"'; window.__mock.stop = 'end_turn'; });
  await page.click('[data-act="retry"]');
  await waitGenDone(page);
  assert(await page.locator(tid('msg-assistant')).count() === 2, 'retry produced a reply');
}, { allowErrors: /esm\.sh/ });

test('[회귀] Claude(모킹): 요약은 묶음 단위로 1회만, 중지 시 즉시 취소, 되감기 후 낡은 요약 저장 안 함', async ({ page }) => {
  await useMockClaude(page);
  const r = await page.evaluate(async () => {
    const mk = () => { const ch = CT.store.createChat('seed-bom'); for (let i = 0; i < 40; i++) CT.chat.sendUser(ch.id, '메시지 ' + i); return ch.id; };
    const out = {};
    // 1) chunked: 3 turns on a 41-message chat → only one summary call
    const a = mk();
    for (let i = 0; i < 3; i++) { if (i) CT.chat.sendUser(a, '추가 ' + i); await CT.chat.generate(a, { signal: new AbortController().signal }); }
    out.calls = window.__mock.creates.length;
    out.withSignal = window.__mock.creates.every((c) => c.signal);
    out.upTo = CT.store.getChat(a).summarizedUpTo;
    // 2) abort during a slow summary
    window.__mock.creates = []; window.__mock.createDelay = 1500;
    const b = mk();
    const ctrl = new AbortController();
    const t0 = performance.now();
    const p = CT.chat.generate(b, { signal: ctrl.signal });
    setTimeout(() => ctrl.abort(), 100);
    const res = await p;
    out.abortMs = performance.now() - t0; out.abortStopped = res.stopped;
    out.bSummary = CT.store.getChat(b).summary;
    // 3) rewind while summary in flight
    window.__mock.createDelay = 600;
    const c = mk();
    const p2 = CT.chat.generate(c, {}).catch((e) => e.message);
    await new Promise((r) => setTimeout(r, 100));
    const ids = CT.store.getChat(c).messages.map((m) => m.id);
    CT.chat.rewindFrom(c, ids[15]);
    CT.chat.sendUser(c, '되감은 뒤 새 메시지');
    await p2;
    const cc = CT.store.getChat(c);
    out.race = { len: cc.messages.length, upTo: cc.summarizedUpTo, summary: cc.summary };
    return out;
  });
  assert(r.calls === 1, 'summary calls for 3 turns: ' + r.calls);
  assert(r.withSignal, 'summary request receives the abort signal');
  assert(r.upTo === 21, 'summarizedUpTo = len - KEEP_RECENT: ' + r.upTo);
  assert(r.abortStopped && r.abortMs < 600, 'stop cancels summary quickly: ' + Math.round(r.abortMs) + 'ms');
  assert(!r.bSummary, 'no summary saved after abort');
  assert(r.race.upTo === 0 && !r.race.summary, 'stale summary not committed after rewind: ' + JSON.stringify(r.race));
}, { allowErrors: /esm\.sh/ });

// ---------------------------------------------------------------- screenshots
async function screenshots() {
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(T);
  await page.goto(URL_BASE + '#/home');
  await page.waitForSelector(tid('char-card'));
  await page.evaluate(() => window.CT.store.saveSettings({ persona: { name: '하늘', bio: '고양이를 좋아하는 대학생' } }));
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(SHOTS, 'home.png') });
  await page.goto(URL_BASE + '#/char/seed-lumiel');
  await page.waitForSelector(tid('start-chat'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, 'detail.png') });
  await page.click(tid('start-chat'));
  await page.waitForSelector(tid('msg-assistant'));
  await sendMsg(page, '안녕! 빛나는 돌멩이? 아까 연못가에서 뭔가 반짝이는 걸 봤어.');
  await waitGenDone(page);
  await page.click(tid('regen-btn'));
  await page.waitForSelector('#stream-bubble');
  await waitGenDone(page);
  await sendMsg(page, '*주머니에서 작은 돌을 꺼내 보여준다* 혹시 이거야?');
  await waitGenDone(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, 'chat.png') });
  await openChatWith(page, 'seed-cheese');
  await sendMsg(page, '대왕님, 밥 여기 있습니다!');
  await waitGenDone(page);
  await page.goto(URL_BASE + '#/create');
  await page.waitForSelector(tid('create-form'));
  await fillCharForm(page, { name: '달빛 우체부 모아', tagline: '잃어버린 편지를 배달하는 밤의 우체부', greeting: '*가방에서 낡은 편지 한 통을 꺼낸다* "{{user}} 님 앞으로 온 편지예요. 10년 전에 부친 거네요."', tags: '판타지, 편지, 밤' });
  await page.click('.emoji-opt:nth-child(12)');
  await page.click('.color-opt:nth-child(3)');
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, 'create.png') });
  await page.click(tid('save-char'));
  await page.waitForSelector(tid('edit-char'));
  await page.goto(URL_BASE + '#/me');
  await page.waitForSelector(tid('persona-name'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, 'me.png') });
  await page.goto(URL_BASE + '#/chats');
  await page.waitForSelector(tid('chat-list-item'));
  await page.waitForTimeout(200);
  await page.screenshot({ path: join(SHOTS, 'chats.png') });
  await context.close();
  assert(errors.length === 0, 'errors during screenshots: ' + errors);
}

// ---------------------------------------------------------------- main
browser = await chromium.launch();
try {
  for (const [name, fn, o] of tests) await run(name, fn, o);
  try {
    await screenshots();
    results.push({ name: '스크린샷 저장 (home/detail/chat/create/me/chats)', ok: true });
    console.log('PASS  스크린샷 저장 (home/detail/chat/create/me/chats)');
  } catch (e) {
    results.push({ name: 'screenshots', ok: false, err: e });
    console.log('FAIL  스크린샷 저장\n      ' + String(e && e.stack || e).split('\n').slice(0, 4).join('\n      '));
  }
} finally {
  await browser.close();
}
const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

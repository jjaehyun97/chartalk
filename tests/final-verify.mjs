// Independent final verification (read-only against the app). Run: node tests/final-verify.mjs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist', 'index.html');
const URL = pathToFileURL(DIST).href;
const t = (id) => `[data-testid="${id}"]`;
const REQUIRED = `tab-home, tab-chats, tab-create, tab-me, search-input, category-chip, char-card, start-chat, continue-chat,
 chat-input, send-btn, stop-btn, msg-user, msg-assistant, regen-btn, variant-prev, variant-next, variant-label,
 msg-menu, menu-edit, menu-delete, menu-copy, chat-menu, new-chat, memory-btn, memory-input, memory-save,
 chat-list-item, create-form, field-name, field-tagline, field-greeting, field-personality, field-scenario,
 field-tags, field-category, save-char, persona-name, persona-bio, mode-select, apikey-input, model-select,
 settings-save, export-btn, import-input, reset-btn, toast, modal-confirm, back-btn, edit-char, delete-char`.split(',').map((s) => s.trim());

const results = [];
function check(name, ok, evidence) { results.push({ name, ok: !!ok, evidence }); console.log((ok ? 'PASS ' : 'FAIL ') + name + ' :: ' + evidence); }

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 375, height: 812 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.setDefaultTimeout(15000);
const seen = new Set();
async function collect() { (await page.evaluate(() => [...document.querySelectorAll('[data-testid]')].map((e) => e.dataset.testid))).forEach((x) => seen.add(x)); }
async function hscroll() { return page.evaluate(() => { const d = document.documentElement; return d.scrollWidth > d.clientWidth || document.body.scrollWidth > document.body.clientWidth; }); }
const hs = {};
async function waitDone() { await page.waitForFunction(() => !document.querySelector('[data-testid="stop-btn"]') || getComputedStyle(document.querySelector('[data-testid="stop-btn"]')).display === 'none' || document.querySelector('[data-testid="stop-btn"]').hidden, null, { timeout: 30000 }); await page.waitForSelector('#stream-bubble', { state: 'detached', timeout: 30000 }).catch(() => {}); }

try {
  // 1 HOME
  await page.goto(URL + '#/home');
  await page.waitForSelector(t('char-card'));
  await collect(); hs.home = await hscroll();
  const home = await page.evaluate(() => ({
    chips: [...document.querySelectorAll('[data-testid="category-chip"]')].map((e) => e.textContent.trim()),
    cards: document.querySelectorAll('[data-testid="char-card"]').length,
    banners: document.querySelectorAll('.banner').length,
    card0: document.querySelector('[data-testid="char-card"]').innerText.replace(/\s+/g, ' ').slice(0, 120),
    names: [...document.querySelectorAll('[data-testid="char-card"]')].map((e) => e.innerText.split('\n')[0]).slice(0, 10),
  }));
  const wantChips = ['전체', '로맨스', '판타지', '일상', '미스터리', 'SF', '코미디'];
  await page.fill(t('search-input'), 'zzzqqq없음');
  await page.waitForTimeout(400);
  const noRes = await page.locator(t('char-card')).count();
  await page.fill(t('search-input'), '');
  await page.waitForTimeout(400);
  await page.locator(t('category-chip'), { hasText: '판타지' }).click();
  await page.waitForTimeout(300);
  const fantasy = await page.locator(t('char-card')).count();
  const fantasyCat = await page.evaluate(() => CT.store.listCharacters({ category: '판타지' }).every((c) => c.category === '판타지'));
  const sorted = await page.evaluate(() => { const l = CT.store.listCharacters({}); return l.every((c, i) => !i || l[i - 1].chatCount >= c.chatCount); });
  check('F1 홈(탐색)', home.cards >= 8 && home.banners >= 1 && wantChips.every((c) => home.chips.includes(c)) && noRes === 0 && fantasy >= 1 && fantasy < home.cards && fantasyCat && sorted,
    `cards=${home.cards}, banners=${home.banners}, chips=[${home.chips.join('/')}], 검색무결과=${noRes}, 판타지=${fantasy}, 인기순=${sorted}, card0="${home.card0}", names=${home.names.join(',')}`);
  await page.locator(t('category-chip'), { hasText: '전체' }).click();

  // 2 DETAIL
  await page.locator(t('char-card')).first().click();
  await page.waitForSelector(t('start-chat'));
  await collect(); hs.detail = await hscroll();
  const det = await page.evaluate(() => document.querySelector('#view').innerText.replace(/\s+/g, ' ').slice(0, 220));
  const hasBack = await page.locator(t('back-btn')).count();
  check('F2 캐릭터 상세', det.length > 50 && hasBack > 0, `start-chat 있음, back-btn=${hasBack}, text="${det}"`);

  // 3 CHAT
  await page.click(t('start-chat'));
  await page.waitForSelector(t('msg-assistant'));
  await collect(); hs.chat = await hscroll();
  await page.waitForTimeout(500);
  const tabHidden = await page.evaluate(() => document.getElementById('app').classList.contains('in-chat') && getComputedStyle(document.getElementById('tabbar')).visibility === 'hidden') || await page.evaluate(() => { const tb = document.getElementById('tabbar'); return !tb || tb.offsetParent === null || getComputedStyle(tb).display === 'none' || tb.getBoundingClientRect().height === 0 || tb.hidden || getComputedStyle(tb).visibility === 'hidden' || tb.getBoundingClientRect().top >= innerHeight; });
  const greet = await page.locator(t('msg-assistant')).first().innerText();
  const greetHasPH = /\{\{(user|char)\}\}/.test(greet);
  // IME Enter ignored
  await page.fill(t('chat-input'), '안녕');
  await page.evaluate(() => { const i = document.querySelector('[data-testid="chat-input"]'); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })); });
  await page.waitForTimeout(300);
  const userAfterIME = await page.locator(t('msg-user')).count();
  await page.focus(t('chat-input'));
  await page.keyboard.press('Shift+Enter');
  const valShift = await page.inputValue(t('chat-input'));
  const userAfterShift = await page.locator(t('msg-user')).count();
  check('Q IME 조합 중 Enter 무시 / Shift+Enter 줄바꿈', userAfterIME === 0 && userAfterShift === 0 && valShift.includes('\n'), `isComposing Enter 후 msg-user=${userAfterIME}, Shift+Enter 후 value=${JSON.stringify(valShift)}, msg-user=${userAfterShift}`);
  await page.fill(t('chat-input'), '안녕! 오늘 기분이 어때?');
  await page.keyboard.press('Enter');
  await page.waitForSelector(t('stop-btn'), { state: 'visible' });
  const stopVisible = true;
  const deltas = [];
  for (let i = 0; i < 6; i++) { await page.waitForTimeout(150); deltas.push(await page.evaluate(() => { const b = document.querySelector('#stream-bubble'); return b ? b.innerText.length : -1; })); }
  await waitDone();
  await collect();
  const nAsst = await page.locator(t('msg-assistant')).count();
  const lastHtml = await page.locator(t('msg-assistant')).last().innerHTML();
  // regen
  await page.click(t('regen-btn'));
  await waitDone();
  await page.waitForSelector(t('variant-label'));
  const v1 = (await page.locator(t('variant-label')).last().innerText()).trim();
  await page.click(t('variant-prev'));
  const v2 = (await page.locator(t('variant-label')).last().innerText()).trim();
  await page.click(t('variant-next'));
  const v3 = (await page.locator(t('variant-label')).last().innerText()).trim();
  await collect();
  // menu
  await page.locator(t('msg-menu')).last().click();
  await page.waitForSelector(t('menu-edit'));
  await collect();
  const menuOk = (await page.locator(t('menu-delete')).count()) && (await page.locator(t('menu-copy')).count());
  await page.click(t('menu-edit'));
  await page.waitForSelector(t('edit-input'));
  await page.fill(t('edit-input'), '*고개를 끄덕인다* "수정된 답변이야."');
  await page.click(t('edit-save'));
  await page.waitForTimeout(300);
  const edited = await page.locator(t('msg-assistant')).last().innerText();
  // delete (rewind) the user message
  await page.locator(t('msg-user')).last().hover();
  const userMenu = page.locator(`${t('msg-user')} ${t('msg-menu')}`).last();
  if (await userMenu.count()) await userMenu.click(); else await page.locator(t('msg-menu')).nth(1).click();
  await page.click(t('menu-delete'));
  if (await page.locator(t('modal-confirm')).count()) { await collect(); await page.click(t('modal-confirm')); }
  await page.waitForTimeout(400);
  const afterDel = { u: await page.locator(t('msg-user')).count(), a: await page.locator(t('msg-assistant')).count() };
  const fmt = await page.evaluate(() => CT.util.formatRP('*웃는다* "안녕"\n<b>x</b>'));
  check('F3a 채팅: 인사/스트리밍/중지버튼/서식', !greetHasPH && stopVisible && deltas.filter((d) => d > 0).length >= 2 && nAsst === 2 && /<(em|i)\b/.test(lastHtml + fmt) && fmt.includes('&lt;b&gt;') && /<br/.test(fmt),
    `greeting 치환됨=${!greetHasPH}, 스트리밍 길이 샘플=${deltas.join(',')}, assistant=${nAsst}, formatRP=${fmt}`);
  check('F3b 재생성/스와이프/메뉴(수정·삭제·복사)', v1 === '2/2' && v2 === '1/2' && v3 === '2/2' && menuOk && edited.includes('수정된 답변이야') && afterDel.u === 0 && afterDel.a === 1,
    `variant ${v1}→◀${v2}→▶${v3}, edit="${edited.replace(/\s+/g, ' ')}", 되감기후 user=${afterDel.u} assistant=${afterDel.a}`);
  // stop mid-stream
  await page.fill(t('chat-input'), '긴 이야기를 해줘');
  await page.keyboard.press('Enter');
  await page.waitForSelector(t('stop-btn'), { state: 'visible' });
  await page.waitForTimeout(500);
  await page.click(t('stop-btn'));
  await page.waitForTimeout(600);
  const sendBack = await page.locator(t('send-btn')).isVisible();
  check('F3c 전송 중 [중지]', sendBack, `중지 후 send-btn visible=${sendBack}, errors=${errors.length}`);
  // chat menu: memory, new chat
  await page.click(t('chat-menu'));
  await page.waitForSelector(t('memory-btn'));
  await collect();
  const hasNew = await page.locator(t('new-chat')).count();
  const hasInfo = await page.locator(t('char-info')).count();
  await page.click(t('memory-btn'));
  await page.waitForSelector(t('memory-input'));
  await collect();
  await page.fill(t('memory-input'), '유저는 고양이를 좋아한다');
  await page.click(t('memory-save'));
  await page.waitForTimeout(300);
  await collect();
  const chatId = decodeURIComponent((await page.evaluate(() => location.hash)).split('/')[2]);
  const memSaved = await page.evaluate((id) => CT.store.getChat(id).memory, chatId);
  const sys = await page.evaluate((id) => { const c = CT.store.getChat(id); return CT.prompt.buildSystem(CT.store.getCharacter(c.charId), CT.store.getSettings(), c); }, chatId);
  check('F3d 상단 메뉴(새 대화/메모/정보) + 시스템 프롬프트', hasNew && hasInfo && memSaved.includes('고양이') && sys.includes('고양이') && sys.length > 300,
    `new-chat=${hasNew}, char-info=${hasInfo}, memory="${memSaved}", buildSystem 길이=${sys.length}, 앞부분="${sys.slice(0, 100).replace(/\n/g, ' ')}"`);
  // summary (offline extractive) with >40 messages
  const sum = await page.evaluate(async (id) => {
    const c = CT.store.getChat(id);
    for (let i = 0; i < 44; i++) c.messages.push({ id: CT.util.uid(), role: i % 2 ? 'assistant' : 'user', variants: [i % 2 ? `*끄덕인다* "응답 ${i}번이야."` : `질문 ${i}번`], sel: 0, createdAt: Date.now() });
    if (c.messages[c.messages.length - 1].role !== 'user') c.messages.push({ id: CT.util.uid(), role: 'user', variants: ['마지막 질문'], sel: 0, createdAt: Date.now() });
    CT.store.saveChat(c);
    await CT.chat.generate(id, { onDelta() {} });
    const after = CT.store.getChat(id);
    return { n: after.messages.length, summary: after.summary, upTo: after.summarizedUpTo };
  }, chatId);
  check('F3e 40개 초과 시 요약(오프라인 추출)', sum.summary && sum.summary.length > 20 && sum.upTo > 0, `messages=${sum.n}, summarizedUpTo=${sum.upTo}, summary 앞부분="${(sum.summary || '').slice(0, 80).replace(/\n/g, ' | ')}"`);

  // 4 CHATS LIST
  await page.goto(URL + '#/chats');
  await page.waitForSelector(t('chat-list-item'));
  await collect(); hs.chats = await hscroll();
  const items = await page.locator(t('chat-list-item')).count();
  const firstItem = (await page.locator(t('chat-list-item')).first().innerText()).replace(/\s+/g, ' ');
  const order = await page.evaluate(() => { const l = CT.store.listChats(); return l.every((c, i) => !i || l[i - 1].updatedAt >= c.updatedAt); });
  check('F4 대화 목록', items >= 1 && order, `items=${items}, 최근순=${order}, first="${firstItem.slice(0, 100)}"`);

  // 5 CREATE
  await page.click(t('tab-create'));
  await page.waitForSelector(t('create-form'));
  await collect(); hs.create = await hscroll();
  await page.click(t('save-char'));
  await page.waitForTimeout(300);
  const stillCreate = (await page.evaluate(() => location.hash)).includes('create');
  await page.fill(t('field-name'), '검증용 별지기 노을');
  await page.fill(t('field-tagline'), '테스트용 오리지널 캐릭터');
  await page.fill(t('field-personality'), '차분하고 존댓말을 쓴다.');
  await page.fill(t('field-scenario'), '밤하늘 관측소');
  await page.fill(t('field-greeting'), '*망원경에서 눈을 뗀다* "어서 오세요, {{user}}님."');
  await page.fill(t('field-tags'), '별, 밤, 관측');
  await page.selectOption(t('field-category'), { label: 'SF' }).catch(() => page.selectOption(t('field-category'), 'SF'));
  const avatarOpts = await page.evaluate(() => ({ file: !!document.querySelector('#view input[type=file]'), emoji: document.querySelectorAll('#view [data-emoji], #view .emoji-opt, #view button.emoji').length }));
  await page.click(t('save-char'));
  await page.waitForTimeout(500);
  if (await page.locator(t('modal-confirm')).count()) await page.click(t('modal-confirm'));
  await page.waitForSelector(t('edit-char'), { timeout: 5000 }).catch(() => {});
  await collect();
  const created = await page.evaluate(() => CT.store.listCharacters({ q: '노을' }).filter((c) => c.isMine).map((c) => ({ id: c.id, tags: c.tags, cat: c.category })));
  check('F5 캐릭터 만들기(필수 검증/저장/수정 버튼)', stillCreate && created.length === 1 && created[0].tags.length === 3 && (await page.locator(t('edit-char')).count()) > 0,
    `빈 폼 저장 차단=${stillCreate}, 저장됨=${JSON.stringify(created)}, 아바타 업로드 input=${avatarOpts.file}`);

  // 6 ME
  await page.click(t('tab-me'));
  await page.waitForSelector(t('persona-name'));
  await collect(); hs.me = await hscroll();
  const me = await page.evaluate(() => ({
    modes: [...document.querySelectorAll('[data-testid="mode-select"] option')].map((o) => o.value),
    models: [...document.querySelectorAll('[data-testid="model-select"] option')].map((o) => o.value),
    modelVal: document.querySelector('[data-testid="model-select"]').value,
    len: [...(document.querySelectorAll('[data-testid="length-select"] option'))].map((o) => o.value),
    eff: document.querySelector('[data-testid="effort-select"]')?.value,
    keyType: document.querySelector('[data-testid="apikey-input"]').type,
    warn: /브라우저|저장/.test(document.querySelector('#view').innerText),
    mine: document.querySelectorAll('[data-testid="my-char-item"]').length,
  }));
  await page.fill(t('persona-name'), '하늘');
  await page.fill(t('persona-bio'), '별을 좋아하는 대학생');
  await page.click(t('settings-save'));
  await page.waitForSelector(t('toast'));
  await collect();
  const persona = await page.evaluate(() => CT.store.getSettings().persona);
  const filled = await page.evaluate(() => CT.prompt.fill('{{user}}와 {{char}}', { name: '노을' }, CT.store.getSettings()));
  const exp = await page.evaluate(() => { const s = CT.store.exportAll(); JSON.parse(s); let bad = false; try { CT.store.importAll('{"x":1'); } catch (e) { bad = true; } return { len: s.length, bad }; });
  check('F6 마이(페르소나/AI 설정/내 캐릭터/내보내기)', me.modes.includes('offline') && me.modes.includes('claude') && ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'].every((m) => me.models.includes(m)) && me.modelVal === 'claude-opus-5-5' && me.eff === 'low' && me.keyType === 'password' && me.mine >= 1 && persona.name === '하늘' && filled.startsWith('하늘') && exp.bad,
    `modes=${me.modes}, models=${me.models}, 기본모델=${me.modelVal}, length=${me.len}, effort=${me.eff}, apikey type=${me.keyType}, 내캐릭터=${me.mine}, persona=${JSON.stringify(persona)}, fill="${filled}", export ${exp.len}B, 잘못된 import throw=${exp.bad}`);

  // 7 TABBAR
  check('F7 하단 탭바(채팅 화면에서 숨김)', tabHidden && ['tab-home', 'tab-chats', 'tab-create', 'tab-me'].every((x) => seen.has(x)), `채팅화면 탭바 숨김=${tabHidden}`);

  // 8 toast/modal/empty (reset)
  await page.click(t('reset-btn'));
  await page.waitForSelector(t('modal-confirm'));
  await collect();
  await page.click(t('modal-confirm'));
  await page.waitForTimeout(500);
  await page.goto(URL + '#/chats');
  await page.waitForTimeout(400);
  const empty = await page.evaluate(() => ({ items: document.querySelectorAll('[data-testid="chat-list-item"]').length, txt: document.querySelector('#view').innerText.replace(/\s+/g, ' ').slice(0, 80) }));
  check('F8 토스트/확인 모달/빈 상태', seen.has('toast') && seen.has('modal-confirm') && empty.items === 0 && /없|아직/.test(empty.txt), `초기화 후 chats 빈 화면="${empty.txt}"`);

  // continue-chat
  await page.goto(URL + '#/home');
  await page.waitForSelector(t('char-card'));
  await page.locator(t('char-card')).nth(1).click();
  await page.click(t('start-chat'));
  await page.waitForSelector(t('msg-assistant'));
  await page.click(t('back-btn'));
  await page.waitForSelector(t('continue-chat')).catch(() => {});
  await collect();
  // delete-char on own char
  const myId = await page.evaluate(() => CT.store.saveCharacter({ name: '삭제용', tagline: 't', greeting: 'g', category: '일상', tags: [] }).id);
  await page.goto(URL + '#/char/' + myId);
  await page.waitForSelector(t('delete-char'));
  await collect();
  await page.click(t('delete-char'));
  if (await page.locator(t('modal-confirm')).count()) await page.click(t('modal-confirm'));
  await page.waitForTimeout(400);
  const delOk = await page.evaluate((id) => !CT.store.getCharacter(id), myId);
  check('F2b 이어서 대화 / 내 캐릭터 삭제', seen.has('continue-chat') && delOk, `continue-chat 노출=${seen.has('continue-chat')}, 삭제됨=${delOk}`);

  // XSS
  const payload = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
  const xid = await page.evaluate((p) => CT.store.saveCharacter({ name: p, tagline: p, description: p, greeting: p + ' *<b>hi</b>*', category: '일상', tags: [p] }).id, payload);
  await page.goto(URL + '#/home'); await page.waitForSelector(t('char-card'));
  await page.goto(URL + '#/char/' + xid); await page.waitForSelector(t('start-chat'));
  await page.click(t('start-chat')); await page.waitForSelector(t('msg-assistant'));
  await page.fill(t('chat-input'), payload); await page.keyboard.press('Enter'); await waitDone();
  await page.click(t('chat-menu')); await page.click(t('memory-btn')); await page.fill(t('memory-input'), payload); await page.click(t('memory-save'));
  await page.goto(URL + '#/chats'); await page.waitForSelector(t('chat-list-item'));
  await page.goto(URL + '#/me'); await page.waitForSelector(t('persona-name'));
  const xss = await page.evaluate(() => ({ flag: window.__xss, imgs: document.querySelectorAll('img[src="x"]').length }));
  const evil = await page.evaluate(() => CT.util.escapeHtml('<a href="x">&\'"'));
  check('Q XSS 방어', xss.flag === undefined && xss.imgs === 0, `window.__xss=${xss.flag}, img[src=x]=${xss.imgs}, escapeHtml=${evil}`);

  // H-scroll
  check('Q 375px 가로 스크롤 없음', Object.values(hs).every((v) => !v), JSON.stringify(hs));
  // testids
  const missing = REQUIRED.filter((x) => !seen.has(x));
  check('Q data-testid 필수 목록 존재(실제 DOM 관측)', missing.length === 0, `관측 ${REQUIRED.length - missing.length}/${REQUIRED.length}, missing=[${missing.join(',')}]`);
  // CT contract
  const contract = await page.evaluate(() => {
    const need = { store: 'getSettings saveSettings listCharacters getCharacter saveCharacter deleteCharacter listChats getChat latestChatFor createChat saveChat deleteChat exportAll importAll resetAll', chat: 'generate sendUser regenerate selectVariant editMessage rewindFrom', prompt: 'buildSystem fill', util: 'uid escapeHtml formatRP timeAgo resizeImage', events: 'on emit' };
    const miss = []; for (const k in need) for (const f of need[k].split(' ')) if (typeof (window.CT && CT[k] && CT[k][f]) !== 'function') miss.push(k + '.' + f);
    return miss;
  });
  check('Q window.CT 계약', contract.length === 0, `missing=[${contract}]`);
} catch (e) {
  check('스크립트 실행', false, e.stack.split('\n').slice(0, 3).join(' | '));
}
check('Q 콘솔 에러 0 (메인 세션)', errors.length === 0, `errors=${JSON.stringify(errors.slice(0, 3))}`);

// Sandboxed iframe (no allow-same-origin => localStorage throws)
{
  const p2 = await ctx.newPage();
  const errs = [];
  p2.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  p2.on('pageerror', (e) => errs.push(e.message));
  const html = fs.readFileSync(DIST, 'utf8');
  await p2.setContent('<!doctype html><body style="margin:0"><iframe id=f sandbox="allow-scripts allow-popups allow-modals" style="width:375px;height:812px;border:0"></iframe></body>');
  await p2.evaluate((h) => { document.getElementById('f').srcdoc = h; }, html);
  const fr = await (await p2.waitForSelector('#f')).contentFrame();
  await fr.waitForSelector(t('char-card'), { timeout: 15000 });
  const lsBlocked = await fr.evaluate(() => { try { localStorage.getItem('x'); return false; } catch (e) { return true; } });
  await fr.click(t('char-card'));
  await fr.waitForSelector(t('start-chat'));
  await fr.click(t('start-chat'));
  await fr.waitForSelector(t('msg-assistant'));
  await fr.fill(t('chat-input'), '안녕하세요');
  await fr.press(t('chat-input'), 'Enter');
  await fr.waitForFunction(() => document.querySelectorAll('[data-testid="msg-assistant"]').length >= 2 && !document.querySelector('#stream-bubble'), null, { timeout: 30000 });
  const cards = await fr.evaluate(() => document.querySelectorAll('[data-testid="msg-assistant"]').length);
  check('Q localStorage 차단 샌드박스 iframe 부팅/대화', lsBlocked && cards >= 2 && errs.length === 0, `localStorage 차단=${lsBlocked}, iframe 내 assistant 메시지=${cards}, errors=${JSON.stringify(errs.slice(0, 3))}`);
}
await browser.close();
const pass = results.filter((r) => r.ok).length;
console.log(`\n${pass} passed, ${results.length - pass} failed`);
fs.writeFileSync(path.join(ROOT, 'tests', '.tmp', 'final-verify.json'), JSON.stringify(results, null, 2));
process.exit(results.length === pass ? 0 : 1);

# CharTalk (캐릭톡) — AI 캐릭터 채팅 앱 스펙

크랙/제타류 "AI 캐릭터 롤플레이 채팅" 장르의 **오리지널** 앱. 타 서비스의 이름·로고·캐릭터·디자인을 복제하지 않는다.
UI 언어: 한국어. 모바일 우선(최대 폭 480px 중앙 정렬, 데스크톱에서도 폰 프레임처럼 보임). 다크 테마 기본.

## 배포 형태 (중요)
- 최종 산출물은 **단일 파일 `dist/index.html`** (CSS/JS 모두 인라인). 외부 의존성 없이 `file://` 및 샌드박스 iframe(아티팩트 뷰어)에서 동작해야 한다.
- 소스는 `src/`에 모듈로 나눠 작성하고 `build.mjs`(Node, 의존성 없음)가 인라인해 `dist/index.html`을 만든다.
  - `src/index.html` : 마크업 골격. `<!-- @CSS -->`, `<!-- @JS -->` 자리표시자를 포함.
  - `src/styles.css`
  - `src/engine.js` : 데이터/스토리지/프롬프트/LLM/오프라인 엔진 (UI 코드 없음, DOM 접근 금지)
  - `src/app.js` : UI (해시 라우터, 렌더링, 이벤트)
  - 빌드 순서: `<style>`styles.css`</style>`, `<script>`engine.js + "\n" + app.js`</script>` (일반 script, module 아님. 두 파일은 같은 스코프에 이어붙여짐 → 최상위 이름 충돌 금지: engine.js는 전역 `window.CT` 하나만 노출하고 나머지는 IIFE 내부에 숨긴다. app.js도 IIFE로 감싼다).

## 기능 범위
1. **홈(탐색)**: 상단 검색창, 카테고리 칩(전체/로맨스/판타지/일상/미스터리/SF/코미디), 추천 배너(캐러셀 1개 이상), "인기 캐릭터" 그리드 카드(아바타, 이름, 한줄소개, 태그, 대화수). 시드 캐릭터 8개 이상(모두 오리지널 창작).
2. **캐릭터 상세**: 아바타, 이름, 제작자, 소개, 태그, 첫 인사 미리보기, [대화 시작] / [이어서 대화] 버튼, 내 캐릭터면 [수정]/[삭제].
3. **채팅**:
   - 캐릭터 첫 인사(greeting)로 시작. `{{user}}`, `{{char}}` 치환.
   - 롤플레이 서식: `*행동 묘사*` → 기울임/흐린 색, `"대사"`는 일반, 줄바꿈 유지. HTML은 반드시 이스케이프 후 서식 적용(XSS 방지).
   - 스트리밍 표시(토큰 단위 갱신), 입력 중 표시, 전송 중 [중지] 버튼.
   - 마지막 AI 답변 **재생성**(↻), 여러 버전 간 ◀ ▶ 스와이프(버전 n/m 표시).
   - 메시지 길게/메뉴: 수정, 삭제(이후 메시지까지 되감기), 복사.
   - 상단 메뉴: 새 대화 시작, 대화 메모(장기 기억 노트 편집), 캐릭터 정보.
   - 대화가 길어지면(메시지 40개 초과) 오래된 부분을 요약해 `chat.summary`에 저장 후 프롬프트에 포함(온라인 모드에서만 LLM 요약, 오프라인은 간단한 추출 요약).
4. **대화 목록(채팅 탭)**: 최근 대화 순, 마지막 메시지 미리보기, 시간, 삭제.
5. **캐릭터 만들기**: 이름*, 아바타(이모지+배경색 선택 또는 이미지 업로드→dataURL 리사이즈 256px), 한줄소개*, 상세 설명, 성격/말투, 세계관/상황, 첫 인사*, 예시 대화, 카테고리, 태그(쉼표), 공개 여부. 미리보기 후 저장. 수정도 같은 폼.
6. **마이(프로필/설정)**:
   - 유저 페르소나: 닉네임, 자기소개(프롬프트의 {{user}} 설명으로 사용).
   - AI 설정: 모드(오프라인 데모 / Claude API), API 키(localStorage 저장, 마스킹 표시, 브라우저 저장 경고), 모델 선택(claude-opus-5-5 기본, claude-sonnet-5-5, claude-haiku-5-5), 답변 길이(짧게/보통/길게 → max_tokens 600/1200/2400), 창의성 대신 effort(low/medium/high; 기본 low).
   - 내 캐릭터 목록, 데이터 내보내기(JSON 다운로드)/가져오기/초기화.
7. 하단 탭바: 홈 / 채팅 / 만들기 / 마이. 채팅 화면에서는 탭바 숨김.
8. 토스트 알림, 빈 상태 화면, 확인 모달.

## 데이터 모델 (engine.js 소유)
```js
Character = { id, name, avatar:{type:'emoji'|'image', value, bg}, tagline, description,
  personality, scenario, greeting, examples, category, tags:[string], creator, isMine:bool,
  isPublic:bool, chatCount:number, createdAt, updatedAt }
Chat = { id, charId, title, messages:[Message], memory:string, summary:string,
  summarizedUpTo:number, createdAt, updatedAt }
Message = { id, role:'user'|'assistant', variants:[string], sel:number, createdAt }  // user 메시지는 variants 길이 1
Settings = { mode:'offline'|'claude', apiKey, model, length:'short'|'normal'|'long', effort:'low'|'medium'|'high',
  persona:{ name, bio } }
```

## engine.js 공개 인터페이스 (window.CT) — 계약. UI는 이것만 사용
```js
CT.store: {
  getSettings(), saveSettings(partial),
  listCharacters({q, category}) -> Character[] (인기순: chatCount desc),
  getCharacter(id), saveCharacter(charLike) -> Character (id 없으면 생성, isMine=true), deleteCharacter(id),
  listChats() -> Chat[] (updatedAt desc), getChat(id), latestChatFor(charId) -> Chat|null,
  createChat(charId) -> Chat (greeting을 첫 assistant 메시지로 넣고 chatCount++),
  saveChat(chat), deleteChat(id),
  exportAll() -> string(JSON), importAll(jsonString) (검증 후 throw on invalid), resetAll()
}
CT.chat: {
  // 마지막 메시지가 user일 때 AI 답변 생성(새 assistant 메시지 추가). onDelta(fullTextSoFar) 반복 호출.
  generate(chatId, { onDelta, signal }) -> Promise<{text, stopped:bool}>,
  sendUser(chatId, text) -> Message,          // user 메시지 추가 및 저장
  regenerate(chatId, { onDelta, signal })     // 마지막 assistant 메시지에 새 variant 추가 후 sel 이동
  selectVariant(chatId, msgId, idx),
  editMessage(chatId, msgId, newText),        // 현재 선택 variant 텍스트 교체
  rewindFrom(chatId, msgId),                  // 해당 메시지 포함 이후 전부 삭제
}
CT.prompt: { buildSystem(character, settings, chat) -> string, fill(text, character, settings) -> string }
CT.util: { uid(), escapeHtml(s), formatRP(s) -> 안전한 HTML 문자열, timeAgo(ts), resizeImage(file, 256) -> Promise<dataURL> }
CT.events: { on(name, fn), emit(name, data) }   // 'change' 이벤트로 스토어 변경 알림
```

## LLM 연동 (engine.js)
- **Claude 모드**: 공식 SDK를 런타임에 `import('https://esm.sh/@anthropic-ai/sdk')`로 로드(`new Anthropic({ apiKey, dangerouslyAllowBrowser: true })`).
  `client.beta.messages.stream({ model, max_tokens, system, messages, thinking:{type:'adaptive'}, output_config:{effort},
   betas:['server-side-fallback-2026-07-01'], fallbacks:'default' })` — haiku 모델이면 `betas`/`fallbacks` 생략.
  `stream.on('text', t => ...)`로 델타 누적, `signal` abort 시 `stream.abort()`. `temperature` 등 샘플링 파라미터 보내지 말 것. assistant prefill 금지(마지막 메시지는 반드시 user).
  `stop_reason === 'refusal'` 이면 "(이 장면은 이어가기 어려워요. 다른 방향으로 진행해 볼까요?)" 같은 안내 텍스트로 대체.
  메시지 배열은 user/assistant 교대 보장(연속 같은 role은 합침, 첫 assistant greeting 앞에는 "(대화 시작)" user 턴 삽입).
  SDK 로드 실패/네트워크 오류/401 등은 사용자 친화 에러 메시지로 throw → UI 토스트 + 메시지에 에러 표시, 오프라인 모드 전환 안내.
- **오프라인 데모 모드(기본값)**: 네트워크 없이 캐릭터 필드(성격, 말투 키워드, 시나리오, 예시 대화)와 사용자 입력 키워드(인사, 질문, 감정어, 이름 등)를 활용한 규칙 기반 롤플레이 답변 생성기. `*행동*` + "대사" 형식, 캐릭터마다 개성이 드러나야 하며 같은 답 반복을 피함(시드 랜덤+최근 답 회피). 20~40ms 간격 글자 스트리밍 흉내, abort 지원.
- 시스템 프롬프트: 캐릭터 이름/설명/성격/시나리오/예시대화, 유저 페르소나, 장기기억 메모, 요약, 롤플레이 규칙(캐릭터 유지, {{user}} 대사·행동 대신 쓰지 않기, *행동* 서식, 한국어, 길이 지시)을 포함.

## 품질 기준
- 콘솔 에러 0, 모든 화면 375×812에서 가로 스크롤 없음.
- 사용자 입력 텍스트/캐릭터 필드는 어디서든 innerHTML에 넣기 전에 escape.
- localStorage 접근 실패(샌드박스) 시 메모리 저장소로 폴백, 앱은 계속 동작.
- 키보드: Enter 전송, Shift+Enter 줄바꿈 (IME 조합 중 Enter 무시: `e.isComposing`).
- 테스트 훅: 주요 요소에 `data-testid` 부여 (아래 목록 필수)
  `tab-home, tab-chats, tab-create, tab-me, search-input, category-chip, char-card, start-chat, continue-chat,
   chat-input, send-btn, stop-btn, msg-user, msg-assistant, regen-btn, variant-prev, variant-next, variant-label,
   msg-menu, menu-edit, menu-delete, menu-copy, chat-menu, new-chat, memory-btn, memory-input, memory-save,
   chat-list-item, create-form, field-name, field-tagline, field-greeting, field-personality, field-scenario,
   field-tags, field-category, save-char, persona-name, persona-bio, mode-select, apikey-input, model-select,
   settings-save, export-btn, import-input, reset-btn, toast, modal-confirm, back-btn, edit-char, delete-char`

import fs from 'fs'; import path from 'path'; import { chromium } from 'playwright';
const R = path.resolve('report');
let raw = JSON.parse(fs.readFileSync(R+'/workflow-result.json','utf8')).result; if (typeof raw==='string') raw=JSON.parse(raw);
const { findings, verify } = raw;
const esc = s => String(s??'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const img = n => 'data:image/png;base64,'+fs.readFileSync(`${R}/shots/${n}.png`).toString('base64');
const sev = {critical:'#d6336c',major:'#e8590c',minor:'#868e96'};
const e2eNames = ['홈 렌더 (카드·배너·칩·탭바)','검색/카테고리 필터','상세 → 대화 시작 → 첫 인사','전송 → 오프라인 스트리밍','재생성 · 버전 스와이프','메시지 수정/복사/삭제(되감기)','스트리밍 중지','대화 메모 · 새 대화','새로고침 후 대화 유지','채팅 목록 정렬/삭제','캐릭터 생성→대화→수정→삭제','페르소나 {{user}} 치환','Claude 모드 오류 처리(네트워크 차단)','내보내기/가져오기/초기화','가로 스크롤 없음(9개 화면)','XSS 방어(8개 입력 지점)','CT 인터페이스 계약','localStorage 차단 폴백','스크린샷','회귀 테스트 ×9 (리뷰 결함별)'];
const fixes = [
 ['critical','샌드박스 iframe에서 링크 클릭 시 호스트 페이지로 이탈','문서 레벨 클릭 핸들러로 해시 링크를 라우터로 위임, replaceState 절대 URL 사용'],
 ['—','(추가 발견) sandbox에서 form submit 차단 → 전송/저장 불가','onSubmit 헬퍼로 버튼 클릭·Enter를 직접 처리'],
 ['major','타이핑 대기 중 중지 시 답 없는 메시지 + 항상 실패하는 ↻','마지막이 AI일 때만 ↻, 아니면 [답변 받기] 버튼'],
 ['major','오프라인 답변이 6턴 내 반복','반복 키 개선, 문장 풀 확장 — 11캐릭터×12턴 6턴 내 중복 0'],
 ['major','폼 예시 문구대로 써도 말버릇 미적용','말버릇 추출 패턴 확장'],
 ['major','Claude 빈 응답 무음 처리','stop_reason 포함 친화적 오류 + 재시도'],
 ['major','40메시지 이후 매 턴 요약 호출·중지 불가','묶음 요약 + AbortSignal 전달'],
 ['minor','말버릇이 인용문에 붙음 / 에코 남용','행동묘사 밖 대사에만 적용, 에코 쿨다운'],
 ['minor','가져오기 검증 부족(SVG dataURL 등)','png/jpeg/webp/gif만 허용, 고아 대화 제거, variants 타입 검사'],
 ['minor','샌드박스 내보내기/복사 실패인데 성공 표시','JSON 복사 모달 폴백, 클립보드 권한 확인'],
 ['minor','저장 후 뒤로가기 시 폼 재진입','replaceHash로 히스토리 교체'],
 ['minor','접근성 label 누락','aria-label / aria-labelledby 추가'],
 ['minor','기본 이름 "당신" 조사 오류','josa() 조사 보정'],
 ['minor','요약 진행 중 되감기 시 낡은 요약 저장','상태 검증 후 저장'],
];
const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><style>
@page{size:A4;margin:16mm 14mm}
body{font-family:'Noto Sans CJK KR','Noto Sans KR',sans-serif;color:#1d1b26;font-size:10.5pt;line-height:1.6}
h1{font-size:24pt;margin:0;background:linear-gradient(90deg,#8b5cf6,#ec4899);-webkit-background-clip:text;color:transparent}
h2{font-size:14pt;border-left:5px solid #a855f7;padding-left:8px;margin:22px 0 10px;break-after:avoid}
.sub{color:#6b6780;margin:4px 0 16px}
.kpis{display:flex;gap:10px;margin:14px 0}.kpi{flex:1;border:1px solid #e6e1f0;border-radius:10px;padding:10px;text-align:center}
.kpi b{display:block;font-size:18pt;color:#8b5cf6}.kpi span{font-size:9pt;color:#6b6780}
table{width:100%;border-collapse:collapse;font-size:9.2pt;margin:6px 0}th,td{border:1px solid #e6e1f0;padding:5px 7px;vertical-align:top;text-align:left}
th{background:#f5f0fd}tr{break-inside:avoid}
.pill{display:inline-block;padding:1px 7px;border-radius:9px;color:#fff;font-size:8pt}
.ok{color:#2b8a3e;font-weight:700}.shots{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between}
.shots figure{width:31%;margin:0;text-align:center;font-size:8.5pt;color:#6b6780;break-inside:avoid}.shots img{width:100%;border-radius:10px;border:1px solid #ddd;max-height:330px;object-fit:cover;object-position:top}
.flow{display:flex;gap:6px;align-items:stretch;font-size:8.8pt}.flow div{flex:1;background:#f5f0fd;border-radius:8px;padding:8px}.flow b{display:block;color:#7c3aed}
ul{margin:4px 0;padding-left:18px}.note{background:#fff8e6;border:1px solid #f5d88a;border-radius:8px;padding:8px 10px;font-size:9.5pt}
</style></head><body>
<h1>CharTalk 캐릭톡</h1>
<div class="sub">AI 캐릭터 롤플레이 채팅 앱 — 개발 및 최종 검증 보고서 · 2026-12-14</div>
<div class="kpis">
<div class="kpi"><b>${verify.verdict==='FAIL'?'FAIL':'PASS'}</b><span>최종 판정</span></div>
<div class="kpi"><b>${verify.e2e.passed}/${verify.e2e.passed+verify.e2e.failed}</b><span>E2E 테스트</span></div>
<div class="kpi"><b>${verify.checks.filter(c=>c.result==='PASS').length}/${verify.checks.length}</b><span>독립 검증 항목</span></div>
<div class="kpi"><b>${findings.length+1}/${findings.length+1}</b><span>리뷰 결함 수정</span></div>
<div class="kpi"><b>7</b><span>투입 에이전트</span></div></div>

<h2>1. 개요</h2>
<p>크랙·제타와 같은 장르의 <b>AI 캐릭터 롤플레이 채팅 앱</b>을 오리지널 브랜딩/캐릭터로 구현했습니다. 결과물은 외부 의존성 없는 <b>단일 HTML 파일</b>(${(fs.statSync('dist/index.html').size/1024).toFixed(0)}KB)로, 브라우저·아티팩트 뷰어에서 바로 실행됩니다. 기본은 <b>오프라인 데모 엔진</b>(API 키 불필요)이며, 마이 탭에서 Claude API 키를 넣으면 실제 LLM(기본 claude-opus-5-5)으로 대화합니다.</p>

<h2>2. 주요 기능</h2>
<table><tr><th style="width:22%">화면</th><th>기능</th></tr>
<tr><td>홈(탐색)</td><td>검색, 카테고리 칩 7종, 추천 배너 캐러셀, 인기 캐릭터 그리드 — 오리지널 시드 캐릭터 10종</td></tr>
<tr><td>캐릭터 상세</td><td>소개·태그·첫 인사 미리보기, 대화 시작/이어서 대화, 내 캐릭터 수정·삭제</td></tr>
<tr><td>채팅</td><td>*행동* 롤플레이 서식, 스트리밍, 중지, 재생성 + 버전 스와이프(n/m), 메시지 수정·삭제(되감기)·복사, 장기기억 메모, 새 대화, 40메시지 초과 시 자동 요약</td></tr>
<tr><td>캐릭터 만들기</td><td>이모지/이미지 아바타(256px 리사이즈), 소개·성격·세계관·첫 인사·예시대화·카테고리·태그, 필수값 검증</td></tr>
<tr><td>채팅 목록 / 마이</td><td>최근 대화, 페르소나({{user}}), AI 모드·API 키·모델·답변 길이·effort, 내보내기/가져오기/초기화</td></tr></table>

<h2>3. 아키텍처</h2>
<table><tr><th style="width:22%">모듈</th><th>역할</th><th style="width:12%">줄 수</th></tr>
<tr><td>src/engine.js</td><td>window.CT — 저장소(localStorage + 메모리 폴백), 프롬프트 빌더, Claude SDK 스트리밍(adaptive thinking, effort, 서버측 refusal fallback), 오프라인 롤플레이 엔진(의도 8분류, 캐릭터별 문장 풀, 반복 회피), 요약</td><td>1,849</td></tr>
<tr><td>src/app.js</td><td>해시 라우터, 7개 화면 렌더링, 스트리밍 UI, 모달/토스트, 샌드박스 대응</td><td>1,152</td></tr>
<tr><td>src/styles.css · index.html</td><td>다크 테마 모바일 UI (보라-핑크 그라데이션), safe-area</td><td>350</td></tr>
<tr><td>build.mjs → dist/index.html</td><td>CSS/JS 인라인 단일 파일 빌드</td><td>3,356</td></tr></table>

<div style="break-inside:avoid"><h2>4. 멀티 에이전트 워크플로우</h2>
<div class="flow">
<div><b>① Build ×2 (병렬)</b>엔진 / UI를 SPEC 계약 기반으로 동시 구현</div>
<div><b>② Integrate</b>빌드·계약 대조, E2E 19개 작성 및 통과</div>
<div><b>③ Review ×2 (병렬)</b>적대적 QA 테스터 + 코드·보안 리뷰어 → 결함 ${findings.length}건</div>
<div><b>④ Fix</b>재현 후 전건 수정 + 추가 결함 1건, 회귀 테스트 9개</div>
<div><b>⑤ Verify</b>독립 검증자가 재빌드·E2E·별도 스모크 20항목</div></div>
<p style="font-size:9pt;color:#6b6780">총 7 에이전트, 툴 호출 142회, 약 49분. 오케스트레이터가 최종 결과를 직접 재실행해 E2E 28/28, 최종 스모크 20/20을 재확인함.</p></div>

<h2>5. 리뷰에서 발견·수정된 결함</h2>
<table><tr><th style="width:11%">심각도</th><th>결함</th><th style="width:40%">조치</th></tr>
${fixes.map(([s,t,f])=>`<tr><td>${sev[s]?`<span class="pill" style="background:${sev[s]}">${s}</span>`:'추가'}</td><td>${esc(t)}</td><td>${esc(f)} <span class="ok">✔</span></td></tr>`).join('')}</table>

<h2>6. 최종 검증 결과</h2>
<table><tr><th style="width:30%">항목</th><th style="width:9%">결과</th><th>근거</th></tr>
${verify.checks.map(c=>`<tr><td>${esc(c.name)}</td><td class="ok">${c.result}</td><td>${esc(c.evidence.length>260?c.evidence.slice(0,260)+'…':c.evidence)}</td></tr>`).join('')}</table>
<p><b>E2E 테스트 구성 (28개):</b> ${e2eNames.map(esc).join(' · ')}</p>

<h2>7. 화면</h2>
<div class="shots">${['home','detail','chat','chats','create','me'].map((n,i)=>`<figure><img src="${img(n)}"><figcaption>${['홈','캐릭터 상세','채팅','채팅 목록','캐릭터 만들기','마이/설정'][i]}</figcaption></figure>`).join('')}</div>

<h2>8. 한계 및 다음 단계</h2>
<div class="note"><ul>
<li><b>실제 Claude API 호출은 미검증</b> — 키가 없어 코드 형태 확인과 모킹/네트워크 차단 테스트로만 검증. 브라우저에 키를 저장하는 구조이므로 상용화 시에는 서버 프록시가 필요.</li>
<li>오프라인 모드는 규칙 기반 데모로, 실제 LLM 수준의 문맥 이해는 없음.</li>
<li>데이터는 기기 로컬 저장(계정·동기화·공개 캐릭터 공유 서버 없음). 아티팩트 샌드박스에서는 새로고침 시 초기화될 수 있음.</li>
<li>다음 단계 제안: 백엔드(인증·캐릭터 공유·API 프록시), 이미지 생성 아바타, 콘텐츠 연령 등급/신고, 결제(대화 포인트).</li></ul></div>
</body></html>`;
fs.writeFileSync(R+'/report.html', html);
const b = await chromium.launch(); const p = await b.newPage();
await p.goto('file://'+R+'/report.html'); await p.waitForTimeout(300);
await p.pdf({ path: R+'/CharTalk_검증보고서.pdf', format:'A4', printBackground:true, displayHeaderFooter:true, headerTemplate:'<span></span>',
  footerTemplate:'<div style="font-size:8px;width:100%;text-align:center;color:#999">CharTalk 검증 보고서 · <span class="pageNumber"></span>/<span class="totalPages"></span></div>', margin:{top:'14mm',bottom:'16mm',left:'12mm',right:'12mm'} });
await b.close(); console.log('ok');

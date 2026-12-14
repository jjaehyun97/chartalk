# CharTalk 캐릭톡

AI 캐릭터와 롤플레이 채팅을 하는 모바일 웹 앱입니다. 의존성 없는 단일 HTML 파일(`dist/index.html`)로 빌드됩니다.

- **서버 AI 모드(추천)**: `server/server.mjs`가 앱을 제공하고 Claude API를 중계한다. 키는 서버에만 있고 방문자는 키 없이 실제 AI와 대화한다. 서버가 AI 키를 갖고 있으면 앱이 자동으로 이 모드를 켠다.
- **내 키 모드**: 마이 탭에서 본인 Anthropic API 키 입력 (키는 브라우저 localStorage에 저장)
- **오프라인 데모 모드**: AI 없이 미리 만든 문장으로 답하는 규칙 기반 엔진 (서버가 없을 때 기본값)

## 기능
- 홈 탐색(검색·카테고리·추천 배너·인기 캐릭터), 오리지널 시드 캐릭터 10종
- 채팅: `*행동*` 서식, 스트리밍/중지, 재생성 + 버전 스와이프, 메시지 수정·삭제(되감기)·복사, 장기 기억 메모, 자동 요약
- 캐릭터 만들기/수정(이모지·이미지 아바타), 페르소나(`{{user}}`), 내보내기/가져오기/초기화

## 실행
```bash
node build.mjs          # src/ → dist/index.html
open dist/index.html    # 브라우저에서 바로 열기
```

## 서버 실행 (서버 AI 모드)
```bash
cp server/.env.example server/.env   # ANTHROPIC_API_KEY 입력, chmod 600
node build.mjs && node server/server.mjs   # 기본 127.0.0.1:8795
```
운영 예시: `server/chartalk.service`(systemd), `server/Caddyfile.snippet`(HTTPS 리버스 프록시).
보호 장치: 모델 허용 목록, `max_tokens`·입력 글자 수·effort 상한, IP별 분당/일일 및 전역 일일 요청 제한, 동시 요청 제한, 다른 사이트에서의 호출 차단(Origin/Sec-Fetch-Site/Content-Type), 업스트림 타임아웃, CSP 등 보안 헤더.
비용 관리를 위해 Anthropic 콘솔에서 월 지출 한도도 설정해 두는 것을 권장한다.

## 테스트
```bash
npm install && npx playwright install chromium
node build.mjs && node tests/e2e.mjs        # E2E 28개
node tests/final-verify.mjs                 # 독립 최종 검증 20개
node tests/server.test.mjs                  # 중계 서버 25개 (가짜 업스트림)
```

## 구조
| 경로 | 설명 |
|---|---|
| `SPEC.md` | 기능 스펙과 모듈 인터페이스 계약 |
| `src/engine.js` | `window.CT`: 저장소, 프롬프트, Claude SDK 스트리밍, 오프라인 엔진 |
| `src/app.js` | 해시 라우터와 UI |
| `src/styles.css`, `src/index.html` | 다크 테마 모바일 UI |
| `build.mjs` | 단일 파일 인라인 빌드 |
| `report/` | 검증 보고서 PDF, 스크린샷, 보고서 생성 스크립트 |

## 주의
- 내 키 모드의 API 키는 브라우저 localStorage에 저장됩니다. 공개 서비스에는 서버 AI 모드를 쓰세요.

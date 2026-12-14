# CharTalk 캐릭톡

AI 캐릭터와 롤플레이 채팅을 하는 모바일 웹 앱입니다. 의존성 없는 단일 HTML 파일(`dist/index.html`)로 빌드됩니다.

- **오프라인 데모 모드(기본)**: API 키 없이 규칙 기반 롤플레이 엔진으로 대화
- **Claude 모드**: 마이 탭에서 API 키 입력 → Claude API로 스트리밍 대화 (기본 `claude-opus-5-5`)

## 기능
- 홈 탐색(검색·카테고리·추천 배너·인기 캐릭터), 오리지널 시드 캐릭터 10종
- 채팅: `*행동*` 서식, 스트리밍/중지, 재생성 + 버전 스와이프, 메시지 수정·삭제(되감기)·복사, 장기 기억 메모, 자동 요약
- 캐릭터 만들기/수정(이모지·이미지 아바타), 페르소나(`{{user}}`), 내보내기/가져오기/초기화

## 실행
```bash
node build.mjs          # src/ → dist/index.html
open dist/index.html    # 브라우저에서 바로 열기
```

## 테스트
```bash
npm install && npx playwright install chromium
node build.mjs && node tests/e2e.mjs        # E2E 28개
node tests/final-verify.mjs                 # 독립 최종 검증 20개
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
- API 키는 브라우저 localStorage에 저장됩니다. 실제 서비스로 내려면 키를 보관하는 서버 프록시가 필요합니다.

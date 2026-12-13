# API 서버 (네이버클라우드용)

`api/*.ts` 의 여섯 핸들러를 일반 Node 서버로 띄운다. Vercel 배포는 그대로 동작한다(같은 핸들러를 쓴다).

## 실행

```
npm run build:server      # dist-server/main.mjs 한 파일로 묶음
npm run start:server      # 기본 8080 포트
```

Docker:

```
docker build -t modu-yeonae-api .
docker run --rm -p 8080:8080 --env-file .env.local modu-yeonae-api
```

- 상태 확인: `GET /healthz` → `{ "ok": true, "provider": "anthropic" | "clova" }`
- API: `POST /api/chat | compat | fortune | kakao | personality | tarot` (요청·응답 형식은 기존과 같다)
- 접속 기록은 주소·상태 코드·걸린 시간·요청 ID만 남긴다. 대화 내용은 남기지 않는다.

## 환경 변수

| 이름 | 설명 |
|---|---|
| `LLM_PROVIDER` | 비우거나 `anthropic` 이면 Claude, `clova` 면 HyperCLOVA X |
| `ANTHROPIC_API_KEY` 등 | 기존과 같다 |
| `CLOVA_STUDIO_API_KEY` | `LLM_PROVIDER=clova` 일 때 필요 |
| `CLOVA_MODEL` | 선택. 기본 `HCX-007` |
| `PORT` | 선택. 기본 8080 |
| `ALLOWED_ORIGINS` | 다른 출처의 브라우저에서 부를 때 허용할 주소(쉼표 구분). 비우면 허용하지 않는다 |
| `INTERPRET_ACCESS_CODE` | 기존과 같다 |

키는 저장소에 넣지 않는다. 네이버클라우드에서는 Secret Manager 에 두고 실행할 때 주입한다.

## HyperCLOVA X 연결부 (`server/providers/clova.ts`)

- JSON 구조 출력이 되는 HCX-007 로만 보낸다. 추론은 끈다(구조 출력과 함께 쓸 수 없다).
- 스키마에서 `additionalProperties`, `pattern`, `minLength`, `maxLength` 를 걸러낸다.
- **이미지가 든 요청(카톡 캡처 추출)은 아직 받지 않는다.** HCX-005 는 이미지를 받지만 구조 출력이 안 된다.
- 실제 CLOVA Studio 호출은 아직 해 보지 않았다(키 없음). 단위 테스트는 문서의 요청·응답 형식을 기준으로 한 가짜 응답으로 돈다.

## 아직 없는 것

DB, 로그인, 턴·크레딧, 결제. `claude/모두의연애_NCP_개발준비_261210.md` 의 2단계부터다.
캐시와 요청 제한은 서버 메모리에 있으므로 서버를 2대 이상 띄우면 서버마다 따로 센다.

## 대화 저장 (/v1) — 2단계

`DATABASE_URL` 과 `DATA_KEYS` 가 둘 다 있으면 `/v1` 이 켜진다(`/healthz` 의 `storage: true`). 없으면 기존 `/api/*` 만 동작한다.

### 로컬에서 켜기

```bash
docker compose up -d db                      # 로컬 PostgreSQL (127.0.0.1:5432)
# .env.local 에 직접 적는다:
#   DATABASE_URL=postgres://yeonae:local-dev-only@127.0.0.1:5432/yeonae
#   DATA_KEYS=<아래 명령이 출력한 값>
node -e "console.log('1:'+require('crypto').randomBytes(32).toString('base64'))"
npm run build:server
node --env-file=.env.local dist-server/migrate-cli.mjs   # 표 만들기 (다시 돌려도 안전)
node --env-file=.env.local dist-server/main.mjs
```

### 암호화 키

- 제목·본문·메모·초안은 DB 에 넣기 전에 AES-256-GCM 으로 암호화한다(`server/crypto.ts`). DB 만 열어서는 읽을 수 없다.
- 키는 환경변수로만 받는다. 운영 값은 네이버클라우드 Secret Manager 에 두고, 저장소·문서·채팅에 적지 않는다.
- **키를 잃으면 저장된 대화를 읽을 수 없다.** 운영 키는 Secret Manager 에 버전을 남겨 보관한다.
- 키 교체: `DATA_KEYS="1:옛키,2:새키"` 로 새 번호를 추가하면 새 글은 2번으로 쓰고 옛 글은 1번으로 읽는다. 옛 번호는 그 키로 쓴 글이 남아 있는 동안 빼지 않는다.

### API

모든 요청에 `Authorization: Bearer <토큰>` (`POST /v1/actors` 제외). `INTERPRET_ACCESS_CODE` 를 걸어 두었으면 `x-access-code` 도 필요하다.

| 주소 | 내용 |
|---|---|
| `POST /v1/actors` | 익명 이용자 발급 → `{ actorId, token }`. 토큰은 이때만 볼 수 있고 서버에는 해시만 남는다 |
| `GET /v1/me` · `DELETE /v1/me` | 확인 · 내 데이터 전체 삭제 |
| `GET /v1/rooms?character=` | 대화방 목록(본문 없음) |
| `POST /v1/rooms` | `{ character, title, id?, kind?, origin?, parentId? }`. `id` 를 브라우저가 정해 보내면 같은 요청을 다시 보내도 방이 하나다 |
| `GET /v1/rooms/:id` | 방(초안 포함)과 메시지 |
| `PATCH /v1/rooms/:id` | `{ title?, pinned?, draft? }` |
| `DELETE /v1/rooms/:id` | 방과 메시지 즉시 삭제 |
| `POST /v1/rooms/:id/messages` | `{ requestId, content, topic?, episodeId?, context?: { hub, userAge, speech, profile } }` → `{ status, replayed, silent, messages }` |
| `GET /v1/requests/:id` | 연결이 끊겼을 때 처리 결과 조회 |

메시지 전송의 오류 코드: `processing`(같은 요청을 처리 중), `room_busy`(같은 방의 앞 요청을 처리 중), `superseded`(너무 오래 걸려 다시 받은 요청이 있음), `request_id_conflict`, `too_long`, `unsupported_room`(지금은 기훈·고은·성현·소영 상담방만).

- 같은 `requestId` 를 다시 보내면 모델을 다시 부르지 않고 저장된 답을 돌려준다.
- 모델 호출이 실패하면 사용자 메시지도 저장하지 않는다. 같은 `requestId` 로 다시 보낼 수 있다.
- `context`(성별·나이·말투)는 토스 로그인(3단계) 전까지만 브라우저가 보낸다. 서버에 저장하지 않는다.

### 배포 때

1. 이미지 빌드 → `node migrate-cli.mjs` 를 먼저 한 번 실행 → 서버 교체.
2. 마이그레이션 파일은 `infra/migrations/NNNN_이름.sql` 로 추가한다. 이미 적용한 파일은 고치지 않는다.

## 화면도 이 서버에서 (검토용)

- 이미지에 화면 빌드 결과가 함께 들어 있고(`WEB_DIR=/app/web`), 서버가 `/` 아래로 내준다. 화면 주소(`/chat/…` 등)는 `index.html` 로, `/api`·`/v1` 은 그대로 API 로 간다.
- 출시용 화면은 여기가 아니라 토스 콘솔에 올린다. 이 주소는 기획 검토용이다.
- 화면은 처음 열릴 때 `/healthz` 를 보고 서버 저장을 쓸 수 있는지 정한다(`storage: true`). 접근 코드가 걸려 있으면 코드를 한 번 묻는다.
- 서버에 저장하는 것: 상담 캐릭터 4명(기훈·고은·성현·소영)의 새 상담. 서화·타로, 상대, 저장된 분석은 아직 이 기기에만 있다.
- 이 기기에 남는 것: 이용자 토큰(`yeonae.actor.v1`), 화면용 상담 사본, 쓰던 글, 답을 받기 전의 보낸 말과 요청 ID(`yeonae.outbox.v1`).
- Vercel 미리보기처럼 `/healthz` 가 없는 곳에서는 예전과 똑같이 전부 이 기기에만 저장한다.

`/v1` 추가분: `GET /v1/ping`(접근 코드 확인), `POST /v1/rooms` 의 `memo`·`topic`, `PATCH /v1/rooms/:id` 의 `memo`(기억 지우기), 메시지 전송의 `seenParts`(연속 말풍선을 본 개수), 응답의 `memo`·`episodes`.

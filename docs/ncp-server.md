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

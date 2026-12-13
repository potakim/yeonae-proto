# 네이버클라우드 시험 서버에 올리기

서버 한 대에 API 와 PostgreSQL 을 Docker 로 함께 띄운다. `/v1` 을 실제 모델로 시험하는 용도다.
운영 구성(Cloud DB for PostgreSQL, 로드밸런서 HTTPS, Secret Manager)은 따로 만든다.

## 1. 콘솔에서 (대표가 직접)

1. Server: Ubuntu 22.04 또는 24.04, 2vCPU / 4GB 이상(이미지 빌드에 메모리가 필요하다), 공인 IP 1개.
2. ACG(방화벽) 인바운드: 22 와 8080 을 **내 PC 의 공인 IP 만** 허용. 0.0.0.0/0 으로 열지 않는다.

## 2. 서버에서

```bash
# Docker 설치
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER && newgrp docker

# 저장소 받기 (비공개 저장소: GitHub 저장소 Settings > Deploy keys 에 읽기 전용 키 등록)
ssh-keygen -t ed25519 -f ~/.ssh/yeonae_deploy -N ""
cat ~/.ssh/yeonae_deploy.pub        # 이 공개키를 Deploy keys 에 붙여 넣는다 (Allow write access 는 끈다)
GIT_SSH_COMMAND="ssh -i ~/.ssh/yeonae_deploy" git clone -b feat/ncp-server git@github.com:potakim/yeonae-proto.git
cd yeonae-proto/infra/dev

./init-env.sh                        # DB 비밀번호·암호화 키·접근 코드를 서버 안에서 만든다
nano .env                            # ANTHROPIC_API_KEY (또는 클로바 키) 를 직접 넣는다
docker compose up -d --build         # DB → 마이그레이션 → API 순서로 뜬다
docker compose ps
docker compose logs migrate api --tail 30
curl -s localhost:8080/healthz       # {"ok":true,"provider":"anthropic","storage":true}
```

## 3. 내 PC 에서 시험 (PowerShell)

`<IP>` 는 서버 공인 IP, `<코드>` 는 서버 `.env` 의 `INTERPRET_ACCESS_CODE` 값이다.

```powershell
$base = "http://<IP>:8080"
$code = @{ "x-access-code" = "<코드>" }
$a = Invoke-RestMethod -Method Post "$base/v1/actors" -Headers $code
$h = $code + @{ Authorization = "Bearer $($a.token)" }
$r = Invoke-RestMethod -Method Post "$base/v1/rooms" -Headers $h -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes('{"character":"hub-f","title":"시험"}'))
$body = @{ requestId = [guid]::NewGuid().ToString(); content = "남친이 요즘 연락이 뜸해졌어"; context = @{ hub = "언니" } } | ConvertTo-Json
$m = Invoke-RestMethod -Method Post "$base/v1/rooms/$($r.room.id)/messages" -Headers $h -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))
$m.messages | Format-List sender, content
# 같은 $body 를 한 번 더 보내면 replayed 가 True 이고 답이 같아야 한다
(Invoke-RestMethod -Method Post "$base/v1/rooms/$($r.room.id)/messages" -Headers $h -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($body))).replayed
```

DB 에 평문이 없는지 서버에서 확인:

```bash
docker compose exec db psql -U yeonae -c "select seq, sender, left(encode(content_enc,'escape'),40) from messages order by seq"
```

## 4. 고쳐서 다시 올리기 · 치우기

```bash
GIT_SSH_COMMAND="ssh -i ~/.ssh/yeonae_deploy" git pull && docker compose up -d --build
docker compose down          # 멈춤 (대화는 남는다)
docker compose down -v       # DB 까지 지움
```

## 알아둘 점

- 지금은 HTTP 다. 접근 코드와 토큰이 암호화 없이 오가므로 ACG 를 내 IP 로만 열어 둔 상태에서만 쓴다. 화면(HTTPS)에서 부르려면 로드밸런서와 인증서가 먼저 필요하다.
- `.env` 를 지우거나 `DATA_KEYS` 를 바꾸면 저장된 대화를 읽을 수 없다.
- 화면은 아직 `/v1` 을 쓰지 않는다. 이 시험은 API 만 확인한다.

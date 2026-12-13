# 네이버클라우드 시험 서버에 올리기

서버 한 대에 API 와 PostgreSQL 을 Docker 로 함께 띄운다. `/v1` 을 실제 모델로 시험하는 용도다.
운영 구성(Cloud DB for PostgreSQL, 로드밸런서 HTTPS, Secret Manager)은 따로 만든다.

## 1. 콘솔에서 (대표가 직접)

1. Server: Ubuntu 22.04 또는 24.04, 2vCPU / 4GB 이상(이미지 빌드에 메모리가 필요하다), 공인 IP 1개.
2. ACG(방화벽) 인바운드: 22 는 **내 PC 의 공인 IP 만** 허용. 도메인(HTTPS)으로 열 때는 80 과 443 을 0.0.0.0/0 으로 연다(인증서 발급에 필요). 8080 은 밖으로 열지 않는다.
3. 도메인의 A 레코드를 서버 공인 IP 로 설정한다.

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
nano .env                            # ANTHROPIC_API_KEY (또는 클로바 키), SITE_DOMAIN, ACME_EMAIL 을 직접 넣는다
docker compose --profile https up -d --build   # DB → 마이그레이션 → API → HTTPS 앞단 순서로 뜬다
docker compose ps
docker compose logs migrate api caddy --tail 30
curl -s localhost:8080/healthz       # {"ok":true,"provider":"anthropic","storage":true}
```

## 3. 내 PC 에서 시험 (PowerShell)

`<도메인>` 은 `.env` 의 `SITE_DOMAIN`, `<코드>` 는 서버 `.env` 의 `INTERPRET_ACCESS_CODE` 값이다.

```powershell
$base = "https://<도메인>"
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
GIT_SSH_COMMAND="ssh -i ~/.ssh/yeonae_deploy" git pull && docker compose --profile https up -d --build
docker compose down          # 멈춤 (대화는 남는다)
docker compose down -v       # DB 까지 지움
```

## 알아둘 점

- 443 은 인터넷 전체에 열려 있다. `/v1` 과 `/api` 는 접근 코드(`INTERPRET_ACCESS_CODE`)가 있어야 쓸 수 있고, `/healthz` 만 코드 없이 응답한다.
- 도메인 없이 시험할 때는 `--profile https` 를 빼고, 서버 안에서 `curl localhost:8080` 으로만 확인한다.
- `.env` 를 지우거나 `DATA_KEYS` 를 바꾸면 저장된 대화를 읽을 수 없다.
- 화면은 아직 `/v1` 을 쓰지 않는다. 이 시험은 API 만 확인한다.

## 시험용 로그인 (토스 로그인이 붙기 전까지)

로그인이 필요한 기능을 시험 서버에서 끝까지 확인하려고 두는 임시 장치다. `.env` 에 아래 한 줄을 넣고 다시 띄우면 켜진다.

```
DEV_LOGIN=1
```

- 접근 코드(`INTERPRET_ACCESS_CODE`)가 걸려 있을 때만 켜진다. 접근 코드 없이 열린 서버에서는 값이 있어도 켜지지 않는다.
- 로그인 안내 시트의 버튼이 시험용 로그인으로 동작하고, 처음 한 번 시험용 크레딧 100개를 준다.
- 실제 서비스(운영 서버)에는 이 값을 넣지 않는다. 토스 로그인이 붙으면 이 장치는 없앤다.

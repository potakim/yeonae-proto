#!/usr/bin/env bash
# 시험 서버용 .env 를 만든다. 비밀값은 이 서버 안에서 만들어 파일에만 쓴다 (화면에 찍지 않는다).
# 이미 있으면 건드리지 않는다: DATA_KEYS 를 바꾸면 저장된 대화를 읽을 수 없다.
set -euo pipefail
cd "$(dirname "$0")"
if [ -e .env ]; then
  echo ".env 가 이미 있어요. 그대로 둡니다."
  exit 0
fi
umask 077
cat > .env <<ENV
# 시험 서버 전용. 저장소에 올리지 않는다 (.gitignore 의 .env)
DB_PASSWORD=$(openssl rand -hex 24)
DATA_KEYS=1:$(openssl rand -base64 32)
# 공개 주소 보호: 요청에 x-access-code 헤더로 같은 값을 보내야 한다
INTERPRET_ACCESS_CODE=$(openssl rand -hex 16)
# 아래는 직접 채운다 (nano .env)
# HTTPS 로 열 도메인 (예: yeonae.kro.kr). 이 도메인의 A 레코드가 이 서버의 공인 IP 를 가리켜야 한다
SITE_DOMAIN=
# 인증서 발급 기관에 등록할 연락처 이메일 (HTTPS 를 쓸 때 필수)
ACME_EMAIL=
ANTHROPIC_API_KEY=
LLM_PROVIDER=
CLOVA_STUDIO_API_KEY=
ALLOWED_ORIGINS=
ENV
echo ".env 를 만들었어요. 모델 키를 넣으세요: nano $(pwd)/.env"

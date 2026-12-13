# API 서버 이미지 (네이버클라우드 Server / Container Registry 용)
# 빌드: docker build -t modu-yeonae-api .
# 실행: docker run --rm -p 8080:8080 --env-file .env.local modu-yeonae-api
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig*.json ./
COPY api ./api
COPY server ./server
COPY src ./src
COPY public ./public
COPY index.html vite.config.ts ./
# 서버 번들과 검토용 화면을 함께 만든다 (출시용 화면은 토스 콘솔에 따로 올린다)
RUN npm run build:server && npm run build

FROM node:22-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
# 번들만 싣는다 (의존성은 번들에 들어 있다). 마이그레이션: docker run --rm --env-file ... <이미지> node migrate-cli.mjs
COPY --from=build /app/dist-server/main.mjs /app/dist-server/migrate-cli.mjs ./
COPY infra/migrations ./infra/migrations
COPY --from=build /app/dist ./web
ENV WEB_DIR=/app/web
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "main.mjs"]

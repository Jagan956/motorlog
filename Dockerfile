FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY client ./client
COPY scripts/build.mjs ./scripts/build.mjs
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim
ENV NODE_ENV=production PORT=8080 SQL_PATH=/app/data/motorlog.sqlite OMP_THREAD_LIMIT=1
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 python3-pil fonts-liberation poppler-utils tesseract-ocr tesseract-ocr-eng && rm -rf /var/lib/apt/lists/* && mkdir -p /app/data && chown node:node /app/data
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
COPY scripts ./scripts
COPY worker ./worker
COPY tests ./tests
COPY --from=build /app/client/term-math.mjs ./client/term-math.mjs
USER node
EXPOSE 8080
CMD ["node", "server/main.mjs"]

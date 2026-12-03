# syntax=docker/dockerfile:1

# ---------- 阶段 1：构建前端 ----------
FROM node:22-bookworm-slim AS web-build
WORKDIR /build
COPY package*.json ./
RUN npm ci
# vite 以 web/ 为 root，配置与源码必须同处 web/ 下
COPY web ./web
RUN npm run build:web

# ---------- 阶段 2：运行时 ----------
FROM node:22-bookworm-slim AS runtime

ENV TZ=Asia/Shanghai \
    NODE_ENV=production

# 系统工具 + Python 数据分析工具链（供 Agent 处理 Excel/CSV/PDF/Word 并出图）
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git ripgrep jq unzip \
      python3 python3-pandas python3-openpyxl python3-matplotlib \
      python3-pypdf python3-docx \
 && rm -rf /var/lib/apt/lists/*

# 锁定 CLI 版本：升级可能改动 stream-json 字段，导致归一化层失效
ARG CLAUDE_CODE_VERSION=2.1.335
RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && claude --version

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

COPY server ./server
COPY shared ./shared
COPY scripts ./scripts
# 协议转换代理：平台只开放 OpenAI 协议，CLI 需要 Anthropic 协议
COPY proxy ./proxy
COPY --from=web-build /build/web/dist ./web/dist

# Claude Code 禁止 root 使用 --dangerously-skip-permissions，因此以 node 用户运行
RUN chmod +x scripts/entrypoint.sh \
 && mkdir -p /data \
 && chown -R node:node /data /app

USER node

ENV PORT=3000 \
    DATA_DIR=/data \
    HOME=/data/agent-home

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["scripts/entrypoint.sh"]
CMD ["node", "server/index.js"]

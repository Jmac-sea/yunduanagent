# ---------- 构建阶段 ----------
# 说明：本 Dockerfile 为骨架，随实现推进补全。
# 关键约束：Claude Code 需在 Linux 环境安装，版本锁定避免事件格式漂移。

FROM node:22-slim AS base

# 容器内时区，避免日志时间错乱
ENV TZ=Asia/Shanghai
ENV NODE_ENV=production

# ---------- CLI 安装 ----------
# 锁定版本：CLI 升级可能改动 stream-json 事件字段，导致归一化层失效
ARG CLAUDE_CODE_VERSION=2.1.335

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git ripgrep unzip \
 && rm -rf /var/lib/apt/lists/*

RUN npm install -g @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}

# 启动自检：CLI 不可用则构建失败，避免运行时才发现
RUN claude --version

# ---------- 应用 ----------
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev || npm install --omit=dev

COPY server ./server
COPY web/dist ./web/dist

# 运行时目录
RUN mkdir -p /data/workspaces /root/.claude

ENV PORT=3000 \
    WORKSPACE_ROOT=/data/workspaces

EXPOSE 3000

# TODO(实施): 等待 server/index.js 落地后启用
# CMD ["node", "server/index.js"]
CMD ["node", "-e", "console.log('骨架阶段：server 尚未实现'); setInterval(()=>{}, 1e9)"]

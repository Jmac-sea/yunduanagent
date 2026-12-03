#!/bin/sh
# 容器入口：准备 CLI 运行环境、启动协议代理、映射模型变量、启动服务
set -e

export HOME="${HOME:-/data/agent-home}"
DATA="${DATA_DIR:-/data}"

mkdir -p "$HOME" "$DATA/db" "$DATA/workspaces"
chown -R "$(id -u):$(id -g)" "$DATA" 2>/dev/null || true

# ---------------------------------------------------------------
# Claude Code 首次引导与信任配置
# ---------------------------------------------------------------
CLAUDE_JSON="$HOME/.claude.json"
if [ ! -f "$CLAUDE_JSON" ]; then
  cat > "$CLAUDE_JSON" <<'EOF'
{
  "hasCompletedOnboarding": true,
  "bypassPermissionsModeAccepted": true,
  "theme": "dark"
}
EOF
fi

# 关键：隔离全局设置。
# 若镜像/挂载里残留 ~/.claude/settings.json，其中 env 的优先级高于
# 进程环境变量，会劫持 ANTHROPIC_BASE_URL（本机开发时踩过这个坑）。
# 显式指定独立配置目录，保证只读我们注入的变量。
export CLAUDE_CONFIG_DIR="$HOME/.claude-config"
mkdir -p "$CLAUDE_CONFIG_DIR"

if [ ! -f "$CLAUDE_CONFIG_DIR/settings.json" ]; then
  cat > "$CLAUDE_CONFIG_DIR/settings.json" <<'EOF'
{
  "permissions": {
    "defaultMode": "bypassPermissions"
  },
  "hasCompletedOnboarding": true
}
EOF
fi

# ---------------------------------------------------------------
# 模型接入
# ---------------------------------------------------------------
# 平台只开放 OpenAI 兼容协议，而 CLI 只认 Anthropic 协议，
# 因此启动本地转换代理，让 CLI 指向 127.0.0.1。
if [ "${MODEL_PROTOCOL:-anthropic}" = "openai" ]; then
  PROXY_PORT="${PROXY_PORT:-8787}"
  echo "[entrypoint] 启动协议转换代理 127.0.0.1:${PROXY_PORT} -> ${MODEL_API_BASE_URL}"
  node proxy/server.js &
  PROXY_PID=$!
  # 等待代理就绪（最多 10s）
  i=0
  while [ $i -lt 50 ]; do
    if node -e "fetch('http://127.0.0.1:${PROXY_PORT}/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null; then
      echo "[entrypoint] 代理已就绪"
      break
    fi
    i=$((i + 1))
    sleep 0.2
  done
  export ANTHROPIC_BASE_URL="http://127.0.0.1:${PROXY_PORT}"
else
  export ANTHROPIC_BASE_URL="${MODEL_API_BASE_URL}"
fi

# 应用统一使用 MODEL_*，CLI 需要 ANTHROPIC_*
export ANTHROPIC_AUTH_TOKEN="${MODEL_API_KEY}"
if [ -n "${MODEL_NAME}" ]; then
  export ANTHROPIC_MODEL="${MODEL_NAME}"
fi

# CLI 端关闭遥测与非交互模式噪音
export CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC="${CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:-1}"

# 转发信号，让代理随主进程一起退出
if [ -n "${PROXY_PID}" ]; then
  trap 'kill ${PROXY_PID} 2>/dev/null; exit 0' TERM INT
fi

exec "$@"

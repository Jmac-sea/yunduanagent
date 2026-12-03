#!/bin/sh
# 容器入口：准备 CLI 运行环境、映射模型变量、启动服务
set -e

export HOME="${HOME:-/data/agent-home}"
mkdir -p "$HOME" "${DATA_DIR:-/data}/db" "${DATA_DIR:-/data}/workspaces"

# 跳过 Claude Code 首次引导与权限确认提示
CLAUDE_JSON="$HOME/.claude.json"
if [ ! -f "$CLAUDE_JSON" ]; then
  cat > "$CLAUDE_JSON" <<'EOF'
{
  "hasCompletedOnboarding": true,
  "bypassPermissionsModeAccepted": true
}
EOF
fi

# 应用统一使用 MODEL_*，此处映射为 CLI 需要的变量（不打印取值）
if [ -n "$MODEL_API_BASE_URL" ]; then export ANTHROPIC_BASE_URL="$MODEL_API_BASE_URL"; fi
if [ -n "$MODEL_API_KEY" ];      then export ANTHROPIC_AUTH_TOKEN="$MODEL_API_KEY"; fi
if [ -n "$MODEL_NAME" ];         then export ANTHROPIC_MODEL="$MODEL_NAME"; fi

exec "$@"

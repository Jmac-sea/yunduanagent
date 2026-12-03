#!/bin/sh
# M0 证据：CLI 可用性与 stream-json 事件格式
echo "=== 环境 ==="
date -u +"%Y-%m-%dT%H:%M:%SZ"
claude --version
node -v
echo
echo "=== 1. stream-json 事件类型（首轮，指定 session-id）==="
SID=$(cat /proc/sys/kernel/random/uuid)
echo "session_id=$SID"
mkdir -p /tmp/ws && cd /tmp/ws
claude -p "回复 ok，不要做别的事" \
  --output-format stream-json --verbose \
  --session-id "$SID" \
  --dangerously-skip-permissions 2>&1 | head -c 4000
echo
echo
echo "=== 2. 事件类型统计 ==="
claude -p "说 hi" --output-format stream-json --verbose --dangerously-skip-permissions 2>/dev/null \
  | sed -n 's/.*"type":"\([a-z_]*\)".*/\1/p' | sort | uniq -c
echo
echo "=== 3. --resume 续接验证 ==="
claude -p "我刚才让你回复什么？一句话回答" \
  --output-format stream-json --verbose \
  --resume "$SID" \
  --dangerously-skip-permissions 2>&1 | grep -o '"result":"[^"]*"' | head -3
echo
echo "=== 完成 ==="
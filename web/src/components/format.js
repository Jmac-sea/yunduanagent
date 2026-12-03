/**
 * 文本小工具：截断、换行归一化、代码块提取
 */

/** 超过 max 字符时截断并加省略号 */
export function truncatePreview(text, max = 4000) {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n…（已截断，共 ${value.length} 字符）`;
}

/** 把事件流里的 thinking/text/tool 事件按时间线整理成 run 的时间轴项 */
export function buildTimeline(events, runId) {
  const items = [];

  for (const event of events) {
    if (runId && event.runId !== runId) continue;

    switch (event.type) {
      case 'thinking':
        items.push({ kind: 'thinking', id: `t-${event.seq}`, text: event.text || '' });
        break;

      case 'text': {
        // 相邻 text 事件合并成一段，避免 CLI 分块输出被拆成多个段落
        const last = items[items.length - 1];
        if (last && last.kind === 'text') {
          last.text += event.text || '';
        } else {
          items.push({ kind: 'text', id: `x-${event.seq}`, text: event.text || '' });
        }
        break;
      }

      case 'tool_use': {
        const existing = items.find((item) => item.kind === 'tool' && item.toolId === event.toolId);
        if (existing) {
          existing.name = event.name;
          existing.summary = event.summary;
          existing.input = event.input;
        } else {
          items.push({
            kind: 'tool',
            id: `u-${event.seq}`,
            toolId: event.toolId,
            name: event.name || 'tool',
            summary: event.summary || '',
            input: event.input,
            status: 'running',
            result: null,
          });
        }
        break;
      }

      case 'tool_result': {
        const existing = items.find((item) => item.kind === 'tool' && item.toolId === event.toolId);
        if (existing) {
          existing.status = event.isError ? 'error' : 'done';
          existing.result = { content: event.content ?? '', truncated: Boolean(event.truncated) };
        } else {
          // 结果先到（少见）：也展示出来，别丢信息
          items.push({
            kind: 'tool',
            id: `r-${event.seq}`,
            toolId: event.toolId,
            name: 'tool',
            summary: '',
            input: null,
            status: event.isError ? 'error' : 'done',
            result: { content: event.content ?? '', truncated: Boolean(event.truncated) },
          });
        }
        break;
      }

      case 'error':
        items.push({
          kind: 'error',
          id: `e-${event.seq}`,
          code: event.code,
          message: event.message,
          stderrTail: event.stderrTail,
        });
        break;

      default:
        break;
    }
  }

  return items;
}

/** 从事件里找 run_status 终态 */
export function findRunStatus(events, runId) {
  let status = null;
  for (const event of events) {
    if (event.type !== 'run_status') continue;
    if (runId && event.runId !== runId) continue;
    if (event.status) status = event.status;
  }
  return status;
}

/** 从事件里找 result（用量、耗时、费用） */
export function findResultEvent(events, runId) {
  let result = null;
  for (const event of events) {
    if (event.type !== 'result') continue;
    if (runId && event.runId !== runId) continue;
    result = event;
  }
  return result;
}

/** 数字格式化：token 数 / 费用 */
export function formatTokens(value) {
  if (value == null) return null;
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`;
  return String(value);
}

export function formatCost(value) {
  if (value == null) return null;
  if (value === 0) return '$0';
  if (value < 0.01) return `$${value.toFixed(4)}`;
  return `$${value.toFixed(2)}`;
}

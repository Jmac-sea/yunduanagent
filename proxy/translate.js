/**
 * Anthropic ⇄ OpenAI 协议转换
 *
 * 只做协议翻译，不持有任何业务状态。
 *
 * 入站（Anthropic）：
 *   POST /v1/messages                → POST {上游}/chat/completions
 *   POST /v1/messages/count_tokens   → 本地估算，不打上游
 *   GET  /health                     → 存活探针
 *
 * 上游（OpenAI 兼容）：MODEL_API_BASE_URL 指向 /api/model/v1
 * 鉴权：入站可带 x-api-key 或 Authorization: Bearer；出口统一 Bearer。
 */

/** Anthropic stop_reason ← OpenAI finish_reason */
const STOP_REASON_MAP = {
  stop: 'end_turn',
  length: 'max_tokens',
  tool_calls: 'tool_use',
  function_call: 'tool_use',
  content_filter: 'refusal',
};

/** OpenAI finish_reason ← Anthropic stop_reason（反向，用于少数回传场景） */
const FINISH_REASON_MAP = {
  end_turn: 'stop',
  stop_sequence: 'stop',
  max_tokens: 'length',
  tool_use: 'tool_calls',
  refusal: 'content_filter',
};

/**
 * 把 Anthropic 的 content（字符串或 block 数组）压成纯文本。
 * @param {unknown} content
 * @returns {string}
 */
export function contentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text')
    .map((b) => b.text || '')
    .join('');
}

/**
 * Anthropic 请求 → OpenAI 请求
 * @param {any} body Anthropic /v1/messages 请求体
 * @param {any} cfg  { model }
 * @returns {any}
 */
export function toOpenAIRequest(body, cfg) {
  const messages = [];

  // system 可以是字符串或 block 数组，OpenAI 侧统一成 system 消息
  const system = contentToText(body.system);
  if (system) messages.push({ role: 'system', content: system });

  for (const msg of body.messages || []) {
    if (!msg) continue;

    // 用户/助手消息里可能混有 tool_result / tool_use，需要拆成多条
    if (msg.role === 'assistant') {
      const texts = [];
      const toolCalls = [];

      if (typeof msg.content === 'string') {
        texts.push(msg.content);
      } else if (Array.isArray(msg.content)) {
        for (const block of msg.content) {
          if (block.type === 'text') {
            texts.push(block.text || '');
          } else if (block.type === 'tool_use') {
            toolCalls.push({
              id: block.id,
              type: 'function',
              function: {
                name: block.name,
                arguments: JSON.stringify(block.input ?? {}),
              },
            });
          } else if (block.type === 'thinking' && block.thinking) {
            // 思考内容不回传给上游，避免污染上下文
          }
        }
      }

      const out = { role: 'assistant', content: texts.join('') || null };
      if (toolCalls.length > 0) {
        out.tool_calls = toolCalls;
        if (!out.content) out.content = null;
      }
      messages.push(out);
      continue;
    }

    // user 消息：tool_result 必须单独成 role=tool 消息
    if (typeof msg.content === 'string') {
      messages.push({ role: 'user', content: msg.content });
      continue;
    }

    const userTexts = [];
    for (const block of msg.content || []) {
      if (block.type === 'text') {
        userTexts.push(block.text || '');
      } else if (block.type === 'image') {
        // 上游未验证多模态，退化为占位文本，避免静默丢内容
        userTexts.push('[image omitted: upstream text-only in this build]');
      } else if (block.type === 'tool_result') {
        // 先把已累积的文本冲出去，保证顺序
        if (userTexts.length > 0) {
          messages.push({ role: 'user', content: userTexts.join('') });
          userTexts.length = 0;
        }
        messages.push({
          role: 'tool',
          tool_call_id: block.tool_use_id,
          content: contentToText(block.content) || JSON.stringify(block.content ?? ''),
        });
      }
    }
    if (userTexts.length > 0) {
      messages.push({ role: 'user', content: userTexts.join('') });
    }
  }

  const payload = {
    model: body.model || cfg.model,
    messages,
    max_tokens: body.max_tokens ?? 4096,
  };

  if (body.temperature !== undefined) payload.temperature = body.temperature;
  if (body.top_p !== undefined) payload.top_p = body.top_p;
  if (body.stop_sequences?.length) payload.stop = body.stop_sequences;

  // 工具定义：Anthropic input_schema → OpenAI function.parameters
  if (Array.isArray(body.tools) && body.tools.length > 0) {
    payload.tools = body.tools
      .filter((t) => t && t.name)
      .map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description || '',
          parameters: t.input_schema || { type: 'object', properties: {} },
        },
      }));

    if (body.tool_choice) {
      if (body.tool_choice.type === 'any') payload.tool_choice = 'required';
      else if (body.tool_choice.type === 'auto') payload.tool_choice = 'auto';
      else if (body.tool_choice.type === 'none') payload.tool_choice = 'none';
      else if (body.tool_choice.type === 'tool' && body.tool_choice.name) {
        payload.tool_choice = {
          type: 'function',
          function: { name: body.tool_choice.name },
        };
      }
    }
  }

  return payload;
}

/**
 * 估算 token（count_tokens 接口用）。
 * 只求量级正确，不追求精确：中文按 1 字 ≈ 1 token，英文按 4 字符 ≈ 1 token。
 * @param {any} body
 * @returns {number}
 */
export function estimateTokens(body) {
  const parts = [];
  const push = (v) => {
    if (typeof v === 'string') parts.push(v);
    else if (Array.isArray(v)) v.forEach(push);
    else if (v && typeof v === 'object') {
      if (v.text) parts.push(v.text);
      else if (v.content) push(v.content);
      else if (v.input) parts.push(JSON.stringify(v.input));
    }
  };

  push(body.system);
  for (const m of body.messages || []) push(m.content);
  if (Array.isArray(body.tools)) for (const t of body.tools) parts.push(t.name || '', t.description || '');

  const text = parts.join('\n');
  let ascii = 0;
  let wide = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) > 0x2e80) wide += 1;
    else ascii += 1;
  }
  return Math.max(1, Math.ceil(ascii / 4) + wide);
}

/**
 * 生成 Anthropic 的 message 外壳
 * @param {{id:string, model:string, inputTokens:number}} p
 */
export function messageStart({ id, model, inputTokens }) {
  return {
    id,
    type: 'message',
    role: 'assistant',
    model,
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { input_tokens: inputTokens, output_tokens: 0 },
  };
}

/**
 * OpenAI 非流式响应 → Anthropic 非流式响应
 * @param {any} openai
 * @param {{model:string, inputTokens:number}} ctx
 */
export function toAnthropicResponse(openai, ctx) {
  const choice = openai.choices?.[0] ?? {};
  const msg = choice.message ?? {};
  const content = [];

  if (msg.content) {
    content.push({ type: 'text', text: msg.content });
  }

  for (const call of msg.tool_calls ?? []) {
    let input = {};
    try {
      input = JSON.parse(call.function?.arguments || '{}');
    } catch {
      input = { _raw: call.function?.arguments };
    }
    content.push({
      type: 'tool_use',
      id: call.id,
      name: call.function?.name,
      input,
    });
  }

  // 上游只给 tool_calls 而没有文本时，Anthropic 要求 content 非空
  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }

  return {
    id: `msg_${openai.id || Date.now()}`,
    type: 'message',
    role: 'assistant',
    model: openai.model || ctx.model,
    content,
    stop_reason: STOP_REASON_MAP[choice.finish_reason] || 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: openai.usage?.prompt_tokens ?? ctx.inputTokens,
      output_tokens: openai.usage?.completion_tokens ?? 0,
    },
  };
}

/** 生成 Anthropic SSE 事件行 */
export function sseEvent(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export { STOP_REASON_MAP, FINISH_REASON_MAP };

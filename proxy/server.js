#!/usr/bin/env node
/**
 * 协议转换代理服务
 *
 * 对外表现是一个 Anthropic 兼容端点，对内把请求转发到 OpenAI 兼容上游。
 * Claude Code 只认 Anthropic 协议，而平台只开放 OpenAI 协议，因此需要这一层。
 *
 * 环境变量：
 *   MODEL_API_BASE_URL  上游 OpenAI 兼容地址（含 /v1）
 *   MODEL_API_KEY       上游凭据
 *   MODEL_NAME          默认模型
 *   PROXY_PORT          监听端口，默认 8787
 *
 * 设计取舍：
 * - 只做协议翻译，不落库、不做工具执行，保持无状态，便于容器内重启
 * - 流式转换是本文件的核心，必须严格按 Anthropic 的事件顺序发
 * - 上游错误原样透传 status，让上层能正确分类 401/429/5xx
 */
import http from 'node:http';
import {
  toOpenAIRequest,
  toAnthropicResponse,
  estimateTokens,
  messageStart,
  sseEvent,
  STOP_REASON_MAP,
} from './translate.js';

const PORT = Number.parseInt(process.env.PROXY_PORT || '8787', 10);
const UPSTREAM = (process.env.MODEL_API_BASE_URL || '').replace(/\/+$/, '');
const API_KEY = process.env.MODEL_API_KEY || '';
const DEFAULT_MODEL = process.env.MODEL_NAME || '';
const VERBOSE = process.env.PROXY_VERBOSE === '1';

function log(...args) {
  if (VERBOSE) console.error('[proxy]', ...args);
}

/** 从请求头里取凭据：优先入站的，其次环境变量 */
function pickAuth(req) {
  const header = req.headers.authorization;
  if (header && header.startsWith('Bearer ')) return header.slice(7).trim();
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey) return xApiKey.trim();
  return API_KEY;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 32 * 1024 * 1024) {
        reject(new Error('request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function anthropicError(res, status, type, message) {
  sendJson(res, status, { type: 'error', error: { type, message } });
}

async function callUpstream(payload, auth, signal) {
  return fetch(`${UPSTREAM}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${auth}`,
    },
    body: JSON.stringify(payload),
    signal,
  });
}

/**
 * 流式：OpenAI SSE → Anthropic SSE
 *
 * Anthropic 的事件顺序（必须严格遵守）：
 *   message_start
 *   content_block_start(index=0,text) → content_block_delta* → content_block_stop
 *   [content_block_start(index=n,tool_use) → content_block_delta(input_json_delta)* → content_block_stop]
 *   message_delta(stop_reason) → message_stop
 */
async function streamTranslate(res, upstreamRes, ctx) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });

  const messageId = `msg_${Date.now().toString(36)}`;
  let textIndex = -1;
  let textOpen = false;
  let nextIndex = 0;
  let finished = false;
  let outputTokens = 0;
  let stopReason = 'end_turn';

  /** OpenAI tool_calls 的 index → 我们的 block index */
  const toolBlocks = new Map();

  const write = (chunk) => {
    if (!res.writableEnded) res.write(chunk);
  };

  write(
    sseEvent('message_start', {
      type: 'message_start',
      message: messageStart({
        id: messageId,
        model: ctx.model,
        inputTokens: ctx.inputTokens,
      }),
    }),
  );

  const openText = () => {
    if (textOpen) return;
    textIndex = nextIndex++;
    textOpen = true;
    write(
      sseEvent('content_block_start', {
        type: 'content_block_start',
        index: textIndex,
        content_block: { type: 'text', text: '' },
      }),
    );
  };

  const closeText = () => {
    if (!textOpen) return;
    write(sseEvent('content_block_stop', { type: 'content_block_stop', index: textIndex }));
    textOpen = false;
  };

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for await (const chunk of upstreamRes.body) {
      buffer += decoder.decode(chunk, { stream: true });

      // SSE 以空行分隔事件
      let sep;
      while ((sep = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, sep);
        buffer = buffer.slice(sep + 2);

        for (const line of raw.split('\n')) {
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;

          let parsed;
          try {
            parsed = JSON.parse(data);
          } catch {
            log('skip non-json chunk');
            continue;
          }

          const choice = parsed.choices?.[0];
          if (!choice) {
            if (parsed.usage?.completion_tokens) {
              outputTokens = parsed.usage.completion_tokens;
            }
            continue;
          }
          if (parsed.model) ctx.model = parsed.model;

          const delta = choice.delta ?? {};

          // 文本增量
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            openText();
            write(
              sseEvent('content_block_delta', {
                type: 'content_block_delta',
                index: textIndex,
                delta: { type: 'text_delta', text: delta.content },
              }),
            );
          }

          // 工具调用增量
          for (const call of delta.tool_calls ?? []) {
            const key = call.index ?? 0;
            let block = toolBlocks.get(key);

            if (!block) {
              closeText(); // 文本块必须先关闭，Anthropic 要求块顺序连续
              block = {
                index: nextIndex++,
                id: call.id || `toolu_${Math.random().toString(36).slice(2, 12)}`,
                name: call.function?.name || '',
                started: false,
              };
              toolBlocks.set(key, block);
            }

            if (call.id && block.id.startsWith('toolu_')) block.id = call.id;
            if (call.function?.name) block.name = call.function.name;

            if (!block.started && block.name) {
              block.started = true;
              write(
                sseEvent('content_block_start', {
                  type: 'content_block_start',
                  index: block.index,
                  content_block: {
                    type: 'tool_use',
                    id: block.id,
                    name: block.name,
                    input: {},
                  },
                }),
              );
            }

            const args = call.function?.arguments;
            if (args && block.started) {
              write(
                sseEvent('content_block_delta', {
                  type: 'content_block_delta',
                  index: block.index,
                  delta: { type: 'input_json_delta', partial_json: args },
                }),
              );
            }
          }

          if (choice.finish_reason) {
            stopReason = STOP_REASON_MAP[choice.finish_reason] || 'end_turn';
          }
          if (parsed.usage?.completion_tokens) {
            outputTokens = parsed.usage.completion_tokens;
          }
        }
      }
    }
  } catch (err) {
    log('stream error', err.message);
  }

  if (finished) return;
  finished = true;

  // 收尾：按 Anthropic 顺序关闭所有打开的块
  closeText();
  for (const block of [...toolBlocks.values()].sort((a, b) => a.index - b.index)) {
    if (!block.started) {
      write(
        sseEvent('content_block_start', {
          type: 'content_block_start',
          index: block.index,
          content_block: { type: 'tool_use', id: block.id, name: block.name, input: {} },
        }),
      );
    }
    write(sseEvent('content_block_stop', { type: 'content_block_stop', index: block.index }));
  }

  write(
    sseEvent('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      usage: { output_tokens: outputTokens },
    }),
  );
  write(sseEvent('message_stop', { type: 'message_stop' }));
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);

  if (req.method === 'GET' && (url.pathname === '/health' || url.pathname === '/')) {
    sendJson(res, 200, {
      ok: true,
      service: 'anthropic-to-openai-proxy',
      upstream: UPSTREAM || null,
      model: DEFAULT_MODEL || null,
      credentialsConfigured: Boolean(UPSTREAM && API_KEY),
    });
    return;
  }

  // Claude Code 会打这个接口做上下文预算，本地估算即可，不打上游
  if (req.method === 'POST' && url.pathname.endsWith('/messages/count_tokens')) {
    try {
      const body = JSON.parse(await readBody(req));
      sendJson(res, 200, { input_tokens: estimateTokens(body) });
    } catch (err) {
      anthropicError(res, 400, 'invalid_request_error', err.message);
    }
    return;
  }

  if (req.method === 'POST' && url.pathname.endsWith('/messages')) {
    if (!UPSTREAM) {
      anthropicError(res, 503, 'api_error', '上游地址未配置（MODEL_API_BASE_URL）');
      return;
    }

    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (err) {
      anthropicError(res, 400, 'invalid_request_error', `请求体解析失败: ${err.message}`);
      return;
    }

    const auth = pickAuth(req);
    const model = body.model || DEFAULT_MODEL;
    const payload = toOpenAIRequest(body, { model });
    const wantStream = body.stream === true;

    if (wantStream) payload.stream = true;
    // 让上游在最后一个块返回用量，用于填充 Anthropic 的 usage
    if (wantStream) payload.stream_options = { include_usage: true };

    const inputTokens = estimateTokens(body);
    const controller = new AbortController();
    req.on('close', () => controller.abort());

    let upstreamRes;
    try {
      upstreamRes = await callUpstream(payload, auth, controller.signal);
    } catch (err) {
      anthropicError(res, 502, 'api_error', `上游连接失败: ${err.message}`);
      return;
    }

    if (!upstreamRes.ok) {
      const text = await upstreamRes.text().catch(() => '');
      const status = upstreamRes.status;
      const type =
        status === 401 || status === 403
          ? 'authentication_error'
          : status === 429
            ? 'rate_limit_error'
            : 'api_error';
      // 原样透传状态码，让上层能正确分类
      anthropicError(res, status, type, text.slice(0, 1000) || `上游返回 ${status}`);
      return;
    }

    if (!wantStream) {
      const data = await upstreamRes.json().catch(() => null);
      if (!data) {
        anthropicError(res, 502, 'api_error', '上游返回了非 JSON 响应');
        return;
      }
      sendJson(res, 200, toAnthropicResponse(data, { model, inputTokens }));
      return;
    }

    await streamTranslate(res, upstreamRes, { model, inputTokens });
    return;
  }

  // 未实现的路由：明确报错而不是返回 HTML，便于排查
  anthropicError(res, 404, 'not_found_error', `代理未实现该路由：${req.method} ${url.pathname}`);
});

server.listen(PORT, '127.0.0.1', () => {
  console.error(`[proxy] listening on http://127.0.0.1:${PORT}`);
  console.error(`[proxy] upstream: ${UPSTREAM || '(未配置)'}  model: ${DEFAULT_MODEL || '(未配置)'}`);
});

/** 优雅退出，避免容器 stop 时留下半开连接 */
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}

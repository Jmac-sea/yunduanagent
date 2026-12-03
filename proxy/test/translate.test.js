import { describe, it, expect } from 'vitest';
import {
  contentToText,
  toOpenAIRequest,
  toAnthropicResponse,
  estimateTokens,
  STOP_REASON_MAP,
} from '../translate.js';

describe('contentToText', () => {
  it('字符串原样返回', () => {
    expect(contentToText('hello')).toBe('hello');
  });

  it('block 数组只取 text 块', () => {
    const content = [
      { type: 'text', text: 'a' },
      { type: 'tool_use', id: 't1', name: 'X', input: {} },
      { type: 'text', text: 'b' },
    ];
    expect(contentToText(content)).toBe('ab');
  });

  it('非数组非字符串返回空串', () => {
    expect(contentToText(null)).toBe('');
    expect(contentToText(undefined)).toBe('');
    expect(contentToText(42)).toBe('');
  });
});

describe('toOpenAIRequest 请求转换', () => {
  const cfg = { model: 'linext-5.3-luna' };

  it('system 转成 system 消息且在最前', () => {
    const out = toOpenAIRequest(
      {
        system: '你是助手',
        messages: [{ role: 'user', content: '你好' }],
      },
      cfg,
    );
    expect(out.messages[0]).toEqual({ role: 'system', content: '你是助手' });
    expect(out.messages[1]).toEqual({ role: 'user', content: '你好' });
  });

  it('system 为 block 数组时拼成文本', () => {
    const out = toOpenAIRequest(
      { system: [{ type: 'text', text: 'A' }, { type: 'text', text: 'B' }], messages: [] },
      cfg,
    );
    expect(out.messages[0].content).toBe('AB');
  });

  it('assistant 的 tool_use 转成 tool_calls', () => {
    const out = toOpenAIRequest(
      {
        messages: [
          {
            role: 'assistant',
            content: [
              { type: 'text', text: '我查一下' },
              { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } },
            ],
          },
        ],
      },
      cfg,
    );
    const msg = out.messages[0];
    expect(msg.content).toBe('我查一下');
    expect(msg.tool_calls).toHaveLength(1);
    expect(msg.tool_calls[0].id).toBe('toolu_1');
    expect(msg.tool_calls[0].function.name).toBe('Bash');
    expect(JSON.parse(msg.tool_calls[0].function.arguments)).toEqual({ command: 'ls' });
  });

  it('user 的 tool_result 转成 role=tool 消息', () => {
    const out = toOpenAIRequest(
      {
        messages: [
          {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 'toolu_1', content: '总用量 0' },
              { type: 'text', text: '继续' },
            ],
          },
        ],
      },
      cfg,
    );
    expect(out.messages[0]).toEqual({
      role: 'tool',
      tool_call_id: 'toolu_1',
      content: '总用量 0',
    });
    expect(out.messages[1]).toEqual({ role: 'user', content: '继续' });
  });

  it('tool_result 内容为 block 数组时取文本', () => {
    const out = toOpenAIRequest(
      {
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'tool_result',
                tool_use_id: 'toolu_2',
                content: [{ type: 'text', text: '文件内容' }],
              },
            ],
          },
        ],
      },
      cfg,
    );
    expect(out.messages[0].content).toBe('文件内容');
  });

  it('工具定义 input_schema 映射为 parameters', () => {
    const out = toOpenAIRequest(
      {
        messages: [{ role: 'user', content: 'x' }],
        tools: [
          {
            name: 'get_weather',
            description: '查天气',
            input_schema: {
              type: 'object',
              properties: { city: { type: 'string' } },
              required: ['city'],
            },
          },
        ],
      },
      cfg,
    );
    expect(out.tools[0].type).toBe('function');
    expect(out.tools[0].function.name).toBe('get_weather');
    expect(out.tools[0].function.parameters.required).toEqual(['city']);
  });

  it('tool_choice=any 映射为 required', () => {
    const out = toOpenAIRequest(
      { messages: [], tools: [{ name: 'x' }], tool_choice: { type: 'any' } },
      cfg,
    );
    expect(out.tool_choice).toBe('required');
  });

  it('tool_choice=tool 映射为指定函数', () => {
    const out = toOpenAIRequest(
      {
        messages: [],
        tools: [{ name: 'x' }],
        tool_choice: { type: 'tool', name: 'x' },
      },
      cfg,
    );
    expect(out.tool_choice).toEqual({ type: 'function', function: { name: 'x' } });
  });

  it('参数映射：max_tokens / temperature / stop_sequences', () => {
    const out = toOpenAIRequest(
      {
        messages: [],
        max_tokens: 100,
        temperature: 0.3,
        stop_sequences: ['END'],
      },
      cfg,
    );
    expect(out.max_tokens).toBe(100);
    expect(out.temperature).toBe(0.3);
    expect(out.stop).toEqual(['END']);
  });

  it('模型缺省回退到配置值', () => {
    const out = toOpenAIRequest({ messages: [] }, cfg);
    expect(out.model).toBe('linext-5.3-luna');
  });

  it('thinking 块不回传上游', () => {
    const out = toOpenAIRequest(
      {
        messages: [
          {
            role: 'assistant',
            content: [{ type: 'thinking', thinking: '内部推理' }, { type: 'text', text: '答' }],
          },
        ],
      },
      cfg,
    );
    expect(out.messages[0].content).toBe('答');
  });
});

describe('toAnthropicResponse 响应转换', () => {
  it('文本响应', () => {
    const out = toAnthropicResponse(
      {
        id: 'abc',
        model: 'linext-5.3-luna',
        choices: [{ message: { content: '你好' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 3 },
      },
      { model: 'linext-5.3-luna', inputTokens: 10 },
    );
    expect(out.type).toBe('message');
    expect(out.content[0]).toEqual({ type: 'text', text: '你好' });
    expect(out.stop_reason).toBe('end_turn');
    expect(out.usage.input_tokens).toBe(10);
    expect(out.usage.output_tokens).toBe(3);
  });

  it('工具调用响应转成 tool_use block', () => {
    const out = toAnthropicResponse(
      {
        id: 'abc',
        model: 'm',
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  function: { name: 'Bash', arguments: '{"command":"ls"}' },
                },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 5, completion_tokens: 2 },
      },
      { model: 'm', inputTokens: 5 },
    );
    expect(out.content).toHaveLength(1);
    expect(out.content[0].type).toBe('tool_use');
    expect(out.content[0].id).toBe('call_1');
    expect(out.content[0].input).toEqual({ command: 'ls' });
    expect(out.stop_reason).toBe('tool_use');
  });

  it('工具参数非法 JSON 时不抛错，保留原文', () => {
    const out = toAnthropicResponse(
      {
        id: 'x',
        choices: [
          {
            message: {
              tool_calls: [{ id: 'c', function: { name: 'F', arguments: 'not-json' } }],
            },
            finish_reason: 'tool_calls',
          },
        ],
      },
      { model: 'm', inputTokens: 1 },
    );
    expect(out.content[0].input).toEqual({ _raw: 'not-json' });
  });

  it('空 content 补一个空文本块，避免下游报错', () => {
    const out = toAnthropicResponse(
      { id: 'x', choices: [{ message: {}, finish_reason: 'stop' }] },
      { model: 'm', inputTokens: 1 },
    );
    expect(out.content).toHaveLength(1);
    expect(out.content[0].type).toBe('text');
  });

  it('stop_reason 映射', () => {
    const make = (fr) =>
      toAnthropicResponse(
        { id: 'x', choices: [{ message: { content: 'a' }, finish_reason: fr }] },
        { model: 'm', inputTokens: 1 },
      ).stop_reason;
    expect(make('stop')).toBe('end_turn');
    expect(make('length')).toBe('max_tokens');
    expect(make('tool_calls')).toBe('tool_use');
    expect(make('content_filter')).toBe('refusal');
  });
});

describe('estimateTokens', () => {
  it('纯中文按字计', () => {
    const n = estimateTokens({ messages: [{ role: 'user', content: '你好世界' }] });
    expect(n).toBeGreaterThanOrEqual(4);
    expect(n).toBeLessThan(12);
  });

  it('纯英文按 4 字符 1 token', () => {
    const n = estimateTokens({ messages: [{ role: 'user', content: 'abcdefgh' }] });
    expect(n).toBe(2);
  });

  it('空输入至少为 1', () => {
    expect(estimateTokens({ messages: [] })).toBe(1);
  });

  it('统计包含工具定义', () => {
    const a = estimateTokens({ messages: [] });
    const b = estimateTokens({
      messages: [],
      tools: [{ name: 'Bash', description: 'run a command in the shell' }],
    });
    expect(b).toBeGreaterThan(a);
  });
});

describe('STOP_REASON_MAP', () => {
  it('覆盖 OpenAI 的四种 finish_reason', () => {
    expect(STOP_REASON_MAP.stop).toBe('end_turn');
    expect(STOP_REASON_MAP.length).toBe('max_tokens');
    expect(STOP_REASON_MAP.tool_calls).toBe('tool_use');
    expect(STOP_REASON_MAP.content_filter).toBe('refusal');
  });
});

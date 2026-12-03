/**
 * 事件总线：先落库拿 seq，再广播
 *
 * 顺序保证：events 表的主键 seq 是唯一真相来源。补发（按 seq 补）与实时广播
 * 都走同一条路径，所以「断开再连上」不会丢事件，也不会重复。
 *
 * 分工：
 * - 本模块：写入 DB → 拿到 seq → 交给 bus 广播；以及「按 seq 补发」的封装
 * - bus.js：纯内存订阅者注册表，SSE 路由直接用它（M3）
 * - sessions.js：appendEvent 真正写库
 *
 * 本模块不解析 CLI、不感知 HTTP。
 */
import { appendEvent, listEventsAfter, lastSeq } from './sessions.js';
import { publish as busPublish, subscribe as busSubscribe, subscriberCount as busCount, clearSubscribers } from './bus.js';

/** @typedef {{ seq:number, runId:string, type:string, ts:number, [k:string]:unknown }} BusEvent */

/**
 * 数据库行 → 对外事件（payload 展开、seq/type 提顶层）。
 * @param {{ seq:number, run_id:string, type:string, payload:string, created_at:number }} row
 * @returns {BusEvent}
 */
export function toBusEvent(row) {
  let payload = {};
  try {
    payload = JSON.parse(row.payload);
  } catch {
    payload = {};
  }
  return {
    ...payload,
    seq: row.seq,
    runId: row.run_id,
    type: row.type,
    ts: payload.ts ?? row.created_at,
  };
}

/**
 * 发布一条事件：落库 → 拿 seq → 广播。
 * 广播出去的是**数据库行**（M3 的 SSE 路由按行序列化），返回展开后的事件。
 *
 * @param {{ sessionId:string, runId:string, type:string, payload?:Record<string, unknown> }} input
 * @returns {BusEvent}
 */
export function publish({ sessionId, runId, type, payload = {} }) {
  const row = appendEvent({ sessionId, runId, type, payload });
  // 先广播：bus 里是同步的，顺序与 seq 一致
  busPublish(sessionId, row);
  return toBusEvent(row);
}

/**
 * 订阅会话事件：先补发 seq > after 的历史，再接收实时事件。
 * 补发与注册在同一个同步段完成，不会漏事件。
 *
 * @param {string} sessionId
 * @param {number} after 已收到的最大 seq（0 表示从头）
 * @param {(event: BusEvent) => void} handler
 * @returns {() => void} 取消订阅
 */
export function subscribe(sessionId, after, handler) {
  const backlog = listEventsAfter(sessionId, Number.isFinite(after) ? after : 0);

  const unsubscribe = busSubscribe(sessionId, {
    send: (row) => handler(toBusEvent(row)),
  });

  for (const row of backlog) handler(toBusEvent(row));

  return unsubscribe;
}

/** 当前订阅者数量（调试 / 测试用） */
export function subscriberCount(sessionId) {
  return busCount(sessionId);
}

/** 会话最新 seq（前端订阅前先取它，避免重复渲染） */
export function currentSeq(sessionId) {
  return lastSeq(sessionId);
}

/** 清空所有订阅（仅测试用） */
export function resetSubscribers() {
  clearSubscribers();
}

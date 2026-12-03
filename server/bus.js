/**
 * SSE 订阅者注册表
 *
 * 职责边界：
 * - 本文件只管「谁在听某个会话的事件」以及「把事件推给他们」
 * - 事件落库（拿到 seq）在 sessions.appendEvent
 * - 调用方必须先落库、再调 publish，保证补发与实时顺序一致
 *
 * 这是纯内存结构，进程重启即清空——客户端会重连并靠 Last-Event-ID 补发。
 */

/** @type {Map<string, Set<{ send: (event: object) => void }>>} */
const subscribers = new Map();

/**
 * 订阅某会话的事件。
 * @param {string} sessionId
 * @param {{ send: (event: object) => void }} subscriber
 * @returns {() => void} 取消订阅
 */
export function subscribe(sessionId, subscriber) {
  let set = subscribers.get(sessionId);
  if (!set) {
    set = new Set();
    subscribers.set(sessionId, set);
  }
  set.add(subscriber);

  return () => {
    const current = subscribers.get(sessionId);
    if (!current) return;
    current.delete(subscriber);
    if (current.size === 0) subscribers.delete(sessionId);
  };
}

/**
 * 广播一条已落库的事件。任何订阅者抛错都不影响其它订阅者。
 * @param {string} sessionId
 * @param {object} event 形如 { seq, run_id, type, payload, created_at }
 */
export function publish(sessionId, event) {
  const set = subscribers.get(sessionId);
  if (!set) return;

  for (const subscriber of set) {
    try {
      subscriber.send(event);
    } catch {
      // 单个连接异常不能影响其他人；断开的连接会在 close 时被移除
    }
  }
}

/** 当前订阅者数量，供 health 与测试使用 */
export function subscriberCount(sessionId) {
  if (sessionId) return subscribers.get(sessionId)?.size ?? 0;
  let total = 0;
  for (const set of subscribers.values()) total += set.size;
  return total;
}

/** 清空（测试用） */
export function clearSubscribers() {
  subscribers.clear();
}

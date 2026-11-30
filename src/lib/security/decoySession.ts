/**
 * 诱饵会话的内存态。
 *
 * 只活在当前页面会话里：锁定后重新用第二 PIN 进来，勾选与演示录音保持连续
 * （真实 app 不会每次打开都把任务全部复位）；刷新页面或真实解锁后清空。
 * 绝不落盘、不接触任何真实存储——诱饵的任何状态都不进入 IndexedDB /
 * localStorage / 设置导出。
 */

import type { AnalysisRecord } from '@/types';

interface DecoySessionState {
  /** 待办勾选（条目序号）；null = 尚未交互，按模板默认 */
  done: number[] | null;
  /** 语音练习模板的演示录音（仅内存） */
  records: AnalysisRecord[];
}

let state: DecoySessionState = { done: null, records: [] };

export function readDecoySession(): Readonly<DecoySessionState> {
  return state;
}

export function saveDecoyDone(done: Iterable<number>): void {
  state = { ...state, done: Array.from(done) };
}

export function saveDecoyRecords(records: AnalysisRecord[]): void {
  state = { ...state, records };
}

/** 真实解锁 / 关闭应用锁时调用：诱饵痕迹不跨到真实会话 */
export function resetDecoySession(): void {
  state = { done: null, records: [] };
}
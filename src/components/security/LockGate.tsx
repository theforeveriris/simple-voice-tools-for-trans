/**
 * 应用锁根 Gate：锁定时完全不挂载主界面，避免内容出现在截图/读屏里。
 * 初始化完成前显示纯色启动底，不闪出任何应用内容。
 *
 * 解锁揭幕：锁定屏会多留一帧（showLock），先把「锁定屏」交给 View
 * Transitions 拍旧快照，再在回调里同步提交卸载——旧快照（锁屏）保持
 * 不动、新快照（主界面）以解锁按压点为圆心扩散覆盖（svt-theme-reveal，
 * 420ms）。不支持 API / reduced-motion / 伪装（discreet）模式时直接切换——
 * 伪装场景绝不能有动画痕迹。
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useSecurity, useSecurityLifecycle } from '@/lib/security/hook';
import { useStore } from '@/store/useStore';
import { stopLocalApi } from '@/lib/desktop/localApi';
import { smoothTransition } from '@/lib/theme/smooth';
import { LockScreen } from './LockScreen';
import { DecoyApp } from './DecoyApp';

/** 切后台时的全屏遮罩；不渲染任何内容，只挡住最近任务预览 */
function PrivacyMask() {
  return <div className="fixed inset-0 z-[250] bg-surface" aria-hidden />;
}

export function LockGate({ children }: { children: ReactNode }) {
  const security = useSecurity();
  const revealEnabled = useStore((s) => s.settings.motionUnlockReveal);
  useSecurityLifecycle();
  // 锁定屏会滞后一帧卸载：让 View Transitions 能拍到「锁屏还在」的旧快照。
  // 重新上锁（自动锁定等）必须立即盖住内容，隐私优先，不走过渡。
  const [prevLocked, setPrevLocked] = useState(security.locked);
  const [showLock, setShowLock] = useState(security.locked);
  if (prevLocked !== security.locked) {
    setPrevLocked(security.locked);
    if (security.locked) setShowLock(true);
  }
  const wasLocked = useRef(false);

  useEffect(() => {
    if (security.locked) {
      wasLocked.current = true;
      return;
    }
    if (!wasLocked.current || !showLock) return;
    wasLocked.current = false;
    // 关闭「解锁揭幕」或伪装（discreet）模式下不揭幕：
    // 动画本身会暴露「这里藏着东西」
    if (!revealEnabled || security.discreet !== 'normal') {
      // 让出一帧再切，避免在 effect 里同步 setState 触发级联渲染
      const raf = requestAnimationFrame(() => setShowLock(false));
      return () => cancelAnimationFrame(raf);
    }
    // 关键：过渡开始时锁屏仍在 DOM 里，旧快照才是锁屏；
    // flushSync 保证回调用同步提交卸载，浏览器随后拍新快照（主界面）。
    smoothTransition(() => {
      flushSync(() => setShowLock(false));
    });
  }, [security.locked, security.discreet, revealEnabled, showLock]);

  // 锁定或进入诱饵库时停掉桌面本地 API，避免只读服务继续把真实快照暴露在本机端口上
  useEffect(() => {
    if (!security.locked && !security.decoy) return;
    void stopLocalApi().then((stopped) => {
      if (!stopped) console.error('本地 API 未能在锁定 / 诱饵模式下停止');
    });
  }, [security.locked, security.decoy]);

  if (!security.ready) {
    return <div className="fixed inset-0 bg-surface" aria-hidden />;
  }
  if (showLock) {
    return <LockScreen />;
  }
  // 第二 PIN：只渲染独立的空演示界面，不挂载主应用页面 / store
  if (security.decoy) {
    return <DecoyApp />;
  }
  return (
    <>
      {children}
      {security.masked && <PrivacyMask />}
    </>
  );
}

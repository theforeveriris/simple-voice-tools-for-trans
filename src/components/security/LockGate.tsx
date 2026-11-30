/**
 * 应用锁根 Gate：锁定时完全不挂载主界面，避免内容出现在截图/读屏里。
 * 初始化完成前显示纯色启动底，不闪出任何应用内容。
 *
 * 解锁揭幕：捕获「锁定 → 解锁」的沿，把 DOM 变化（锁屏卸载、主界面挂载）
 * 放进 View Transitions 的回调里同步提交，旧快照（锁屏）保持不动、
 * 新快照（主界面）以解锁按压点为圆心扩散覆盖（svt-theme-reveal，420ms）。
 * 不支持 API / reduced-motion / 伪装（discreet）模式时退化为直接切换——
 * 伪装场景绝不能有动画痕迹。
 */

import { useEffect, useRef, type ReactNode } from 'react';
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
  // 上一次快照是否处于锁定：只对「锁定 → 解锁」的沿做揭幕
  const wasLocked = useRef(false);

  useEffect(() => {
    if (security.locked) {
      wasLocked.current = true;
      return;
    }
    if (!wasLocked.current) return;
    wasLocked.current = false;
    // 关闭「解锁揭幕」或伪装（discreet）模式下不揭幕：
    // 动画本身会暴露「这里藏着东西」
    if (!revealEnabled || security.discreet !== 'normal') return;
    // 揭示动作发生在 effect 之后（DOM 已切换），这里的空回调仅复用圆心计算；
    // 旧/新快照由浏览器在本帧补拍——View Transition 对「回调外的既有变化」
    // 会以当前文档状态为新快照，锁屏已经卸载，直接给出「从锁定到主界面」的揭示。
    smoothTransition(() => {});
  }, [security.locked, security.discreet, revealEnabled]);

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
  if (security.locked) {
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

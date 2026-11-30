/**
 * 设置 → 隐私与安全。
 * 应用锁、生物识别、恢复码、后台遮罩、Android 禁止截屏与低调模式。
 */

import { useEffect, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  EyeOff,
  Fingerprint,
  KeyRound,
  LockKeyhole,
  ShieldAlert,
  Smartphone,
  VenetianMask,
} from 'lucide-react';
import { toast } from 'sonner';
import { t } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import { isNative } from '@/lib/platform';
import {
  authenticateBiometric,
  detectBiometric,
  registerWebAuthnCredential,
  restartNativeApp,
  type BiometricAvailability,
  type BiometricCopy,
} from '@/lib/security/biometric';
import { useSecurity } from '@/lib/security/hook';
import { lockNowSafely } from '@/lib/security/manualLock';
import {
  setBackgroundMask,
  setBiometric,
  setDecoyAppearance,
  setDiscreetPreset,
  setDuressWipe,
  setSecureScreen,
} from '@/lib/security/state';
import {
  DECOY_CODE_SAMPLE,
  DECOY_TEMPLATE_OPTIONS,
  MAX_DECOY_CODE,
  buildDecoyDocument,
  decoyDefaultItems,
  decoyDefaultSubtitle,
  decoyDefaultTitle,
  decoyThemeVars,
  normalizeDecoyLook,
} from '@/lib/security/decoy';
import type { DecoyTemplate, DiscreetPreset } from '@/lib/security/types';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
} from '@/components/ui';
import { cn } from '@/lib/utils';
import { SELECT_TRIGGER_CLASS, SettingsSection, SettingRow, SettingsSubPage } from './rows';
import { InfoTip } from './InfoTip';
import { ChangePinDialog, DisableLockDialog, LockSetupDialog, RecoveryCodeDialog } from '@/components/security/SecurityDialogs';
import { DuressPinDialog } from '@/components/security/DuressPinDialog';

function bioCopy(): BiometricCopy {
  return {
    title: t('security.biometricTitle'),
    subtitle: t('security.biometricSubtitle'),
    cancel: t('security.usePin'),
  };
}

function biometricLabel(availability: BiometricAvailability): string {
  if (availability.android === 'strong') return t('security.biometricStrong');
  if (availability.android === 'weak') return t('security.biometricWeak');
  return t('security.biometricUnlockOnly');
}

const PRESET_LABEL: Record<DiscreetPreset, 'security.discreetNormal' | 'security.discreetVoiceNotes' | 'security.discreetVocalLog' | 'security.discreetAudioJournal'> = {
  normal: 'security.discreetNormal',
  voiceNotes: 'security.discreetVoiceNotes',
  vocalLog: 'security.discreetVocalLog',
  audioJournal: 'security.discreetAudioJournal',
};

const DECOY_TEMPLATE_LABEL: Record<DecoyTemplate, 'security.decoyTemplateVoice' | 'security.decoyTemplateNotes' | 'security.decoyTemplateTasks' | 'security.decoyTemplateLedger' | 'security.decoyTemplateCustom'> = {
  voice: 'security.decoyTemplateVoice',
  notes: 'security.decoyTemplateNotes',
  tasks: 'security.decoyTemplateTasks',
  ledger: 'security.decoyTemplateLedger',
  custom: 'security.decoyTemplateCustom',
};

export function SecurityPage({ onBack }: { onBack: () => void }) {
  useI18n();
  const security = useSecurity();
  const [setupOpen, setSetupOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const [changePinOpen, setChangePinOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [duressDialog, setDuressDialog] = useState<'set' | 'remove' | null>(null);
  const [wipeConfirm, setWipeConfirm] = useState(false);
  const [availability, setAvailability] = useState<BiometricAvailability | null>(null);
  const [pendingPreset, setPendingPreset] = useState<DiscreetPreset | null>(null);
  const [busy, setBusy] = useState(false);
  // 伪装空间编辑器（初始值取当前安全配置；保存为「失焦 / 点选」即写，不弹保存按钮）
  const [decoyTemplate, setDecoyTemplate] = useState<DecoyTemplate>(security.decoyLook?.template ?? 'voice');
  const [decoyTitle, setDecoyTitle] = useState(security.decoyLook?.title ?? '');
  const [decoySubtitle, setDecoySubtitle] = useState(security.decoyLook?.subtitle ?? '');
  const [decoyItems, setDecoyItems] = useState((security.decoyLook?.items ?? []).join('\n'));
  const [decoyHtml, setDecoyHtml] = useState(security.decoyLook?.code.html ?? '');
  const [decoyCss, setDecoyCss] = useState(security.decoyLook?.code.css ?? '');
  const [decoyJs, setDecoyJs] = useState(security.decoyLook?.code.js ?? '');
  const [decoyHideLock, setDecoyHideLock] = useState(security.decoyLook?.hideLock ?? false);
  // 预览不随输入实时运行（用户代码里的死循环会卡住页面），点按钮才刷新
  const [previewDoc, setPreviewDoc] = useState('');
  // 预览宽度：诱饵主要在手机上看，默认手机宽
  const [previewPhone, setPreviewPhone] = useState(true);

  // 关闭应用锁时 store 会清掉 decoyLook；本地草稿也必须一起清，
  // 否则再开启锁（或 blur 触发保存）会把旧伪装草稿写回去
  const [prevEnabled, setPrevEnabled] = useState(security.enabled);
  if (prevEnabled !== security.enabled) {
    setPrevEnabled(security.enabled);
    if (!security.enabled) {
      setDecoyTemplate('voice');
      setDecoyTitle('');
      setDecoySubtitle('');
      setDecoyItems('');
      setDecoyHtml('');
      setDecoyCss('');
      setDecoyJs('');
      setDecoyHideLock(false);
      setPreviewDoc('');
    }
  }

  const android = isNative;
  const biometricOn = security.biometric.android !== 'none' || security.biometric.web || security.biometric.windows;

  useEffect(() => {
    void detectBiometric().then(setAvailability).catch(() => setAvailability(null));
  }, []);

  const toggleLock = (enabled: boolean) => {
    if (enabled) setSetupOpen(true);
    else setDisableOpen(true);
  };

  /** 保存伪装空间外观（只写本机安全配置；字段裁剪在 state 层完成） */
  const persistDecoy = (next?: {
    template?: DecoyTemplate;
    title?: string;
    subtitle?: string;
    items?: string;
    code?: { html: string; css: string; js: string };
    hideLock?: boolean;
  }) => {
    void setDecoyAppearance({
      template: next?.template ?? decoyTemplate,
      title: next?.title ?? decoyTitle,
      subtitle: next?.subtitle ?? decoySubtitle,
      items: (next?.items ?? decoyItems).split('\n'),
      code: next?.code ?? { html: decoyHtml, css: decoyCss, js: decoyJs },
      hideLock: next?.hideLock ?? decoyHideLock,
    }).catch(() => toast.error(t('security.changeFailed')));
  };

  const resetDecoy = () => {
    setDecoyTemplate('voice');
    setDecoyTitle('');
    setDecoySubtitle('');
    setDecoyItems('');
    setDecoyHtml('');
    setDecoyCss('');
    setDecoyJs('');
    setDecoyHideLock(false);
    setPreviewDoc('');
    void setDecoyAppearance({
      template: 'voice',
      title: '',
      subtitle: '',
      items: [],
      code: { html: '', css: '', js: '' },
      hideLock: false,
    }).catch(() => toast.error(t('security.changeFailed')));
  };

  /**
   * 代码框的键盘约定：Tab 在光标处插入两个空格，Shift+Tab 按浏览器默认
   * 反向移出焦点，Esc 直接离开代码框——保证不会形成键盘陷阱（WCAG 2.1.2）。
   */
  const insertTab = (
    e: ReactKeyboardEvent<HTMLTextAreaElement>,
    value: string,
    setValue: (next: string) => void,
  ) => {
    if (e.key === 'Escape') {
      e.currentTarget.blur();
      return;
    }
    if (e.key !== 'Tab' || e.shiftKey) return;
    e.preventDefault();
    const el = e.currentTarget;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    setValue(`${value.slice(0, start)}  ${value.slice(end)}`);
    requestAnimationFrame(() => {
      el.selectionStart = el.selectionEnd = start + 2;
    });
  };

  /** 用示例代码填满三个输入框（并立即保存） */
  const loadDecoySample = () => {
    setDecoyHtml(DECOY_CODE_SAMPLE.html);
    setDecoyCss(DECOY_CODE_SAMPLE.css);
    setDecoyJs(DECOY_CODE_SAMPLE.js);
    persistDecoy({ code: { ...DECOY_CODE_SAMPLE } });
  };

  const enableBiometric = async () => {
    setBusy(true);
    try {
      const avail = availability ?? await detectBiometric();
      setAvailability(avail);
      if (!avail || (avail.android === 'none' && !avail.web && !avail.windows)) {
        toast.error(t('security.biometricUnavailable'));
        return;
      }
      if (!security.hasRecovery && avail.android !== 'strong') {
        toast.error(t('security.recoveryRequired'));
        return;
      }
      if (avail.android !== 'none') {
        const ok = await authenticateBiometric(
          { android: avail.android, web: false, windows: false },
          bioCopy(),
        );
        if (!ok) {
          toast.error(t('security.biometricFailed'));
          return;
        }
        await setBiometric({ android: avail.android, web: false, windows: false });
      } else if (avail.windows) {
        const ok = await authenticateBiometric(
          { android: 'none', web: false, windows: true },
          bioCopy(),
        );
        if (!ok) {
          toast.error(t('security.biometricFailed'));
          return;
        }
        await setBiometric({ android: 'none', web: false, windows: true });
      } else if (avail.web) {
        const credential = await registerWebAuthnCredential();
        if (!credential) {
          toast.error(t('security.biometricFailed'));
          return;
        }
        await setBiometric({
          android: 'none',
          web: true,
          windows: false,
          webauthnCredentialId: credential,
        });
      }
      toast.success(t('security.toastBiometricOn'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('security.biometricFailed'));
    } finally {
      setBusy(false);
    }
  };

  const disableBiometric = async () => {
    setBusy(true);
    try {
      await setBiometric({ android: 'none', web: false, windows: false });
      toast.success(t('security.toastBiometricOff'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('security.recoveryRequired'));
    } finally {
      setBusy(false);
    }
  };

  const applyPreset = async () => {
    if (!pendingPreset) return;
    setBusy(true);
    try {
      await setDiscreetPreset(pendingPreset);
      setPendingPreset(null);
      await restartNativeApp();
    } catch {
      toast.error(t('security.discreetSwitchFailed'));
      setBusy(false);
    }
  };

  return (
    <SettingsSubPage title={t('security.title')} onBack={onBack}>
      <SettingsSection icon={LockKeyhole} title={t('security.appLock')}>
        <SettingRow
          label={(
            <InfoTip
              label={t('security.appLock')}
              text={`${t('security.appLockDesc')}\n\n${t('security.localOnly')}`}
              wide
            />
          )}
        >
          <Switch aria-label={t('security.appLock')} checked={security.enabled} onCheckedChange={toggleLock} />
        </SettingRow>
        {security.enabled && (
          <>
            <SettingRow label={<InfoTip label={t('security.changePin')} text={t('security.changePinDesc')} />}>
              <button
                type="button"
                onClick={() => setChangePinOpen(true)}
                className="rounded-full bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent"
              >
                {t('security.changePin')}
              </button>
            </SettingRow>
            <SettingRow label={<InfoTip label={t('security.lockNow')} text={t('security.lockNowDesc')} />}>
              <button
                type="button"
                onClick={() => void lockNowSafely()}
                className="rounded-full bg-accent px-3 py-1.5 text-xs font-semibold text-white"
              >
                {t('security.lockNow')}
              </button>
            </SettingRow>
          </>
        )}
      </SettingsSection>

      {security.enabled && (
        <SettingsSection
        icon={ShieldAlert}
        title={<InfoTip label={t('security.duressSection')} text={t('security.duressNotice')} wide />}
      >
          <SettingRow
            label={(
              <InfoTip
                label={t('security.duressPin')}
                text={security.hasDuressPin ? t('security.duressStatusOn') : t('security.duressStatusOff')}
              />
            )}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDuressDialog('set')}
                className="rounded-full bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent"
              >
                {security.hasDuressPin ? t('security.duressChange') : t('security.duressSet')}
              </button>
              {security.hasDuressPin && (
                <button
                  type="button"
                  onClick={() => setDuressDialog('remove')}
                  className="rounded-full bg-surface-hi px-3 py-1.5 text-xs font-medium text-red-500"
                >
                  {t('common.delete')}
                </button>
              )}
            </div>
          </SettingRow>
          {security.hasDuressPin && (
            <SettingRow label={<InfoTip label={t('security.duressWipe')} text={t('security.duressWipeDesc')} />}>
              <Switch
                aria-label={t('security.duressWipe')}
                checked={security.duressWipe}
                onCheckedChange={(value) => {
                  if (value) setWipeConfirm(true);
                  else void setDuressWipe(false).catch(() => toast.error(t('security.changeFailed')));
                }}
              />
            </SettingRow>
          )}
        </SettingsSection>
      )}

      {security.enabled && (
        <SettingsSection
          icon={VenetianMask}
          title={(
            <InfoTip
              label={t('security.decoyLookSection')}
              text={`${t('security.decoyLookDesc')}\n\n${t('security.decoyCodeHint')}`}
              wide
            />
          )}
        >
          <SettingRow label={t('security.decoyTemplate')} stacked>
            <div className="flex flex-wrap gap-1.5">
              {DECOY_TEMPLATE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => {
                    setDecoyTemplate(option);
                    persistDecoy({ template: option });
                  }}
                  className={cn(
                    'rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                    decoyTemplate === option ? 'bg-accent text-on-accent' : 'bg-surface-hi text-ink-2',
                  )}
                >
                  {t(DECOY_TEMPLATE_LABEL[option])}
                </button>
              ))}
            </div>
          </SettingRow>

          <SettingRow label={<InfoTip label={t('security.decoyHideLock')} text={t('security.decoyHideLockDesc')} />}>
            <Switch
              aria-label={t('security.decoyHideLock')}
              checked={decoyHideLock}
              onCheckedChange={(value) => {
                setDecoyHideLock(value);
                persistDecoy({ hideLock: value });
              }}
            />
          </SettingRow>

          {decoyTemplate === 'custom' ? (
            <>
              <SettingRow label={t('security.decoyCodeHtml')} stacked>
                <textarea
                  value={decoyHtml}
                  onChange={(e) => setDecoyHtml(e.target.value)}
                  onBlur={() => persistDecoy()}
                  rows={6}
                  spellCheck={false}
                  onKeyDown={(e) => insertTab(e, decoyHtml, setDecoyHtml)}
                  placeholder={'<h1>我的备忘录</h1>\n<p>今天也要加油。</p>'}
                  className="w-full resize-y rounded-xl border border-line bg-card px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none placeholder:text-ink-2/50 focus:border-accent"
                />
                <p className={cn(
                  'mt-1 px-0.5 text-[10px] tabular-nums',
                  decoyHtml.length > MAX_DECOY_CODE.html ? 'text-red-500' : 'text-ink-2/70',
                )}>
                  {decoyHtml.length} / {MAX_DECOY_CODE.html}
                </p>
              </SettingRow>
              <SettingRow label={t('security.decoyCodeCss')} stacked>
                <textarea
                  value={decoyCss}
                  onChange={(e) => setDecoyCss(e.target.value)}
                  onBlur={() => persistDecoy()}
                  rows={5}
                  spellCheck={false}
                  onKeyDown={(e) => insertTab(e, decoyCss, setDecoyCss)}
                  placeholder={'body { font-family: sans-serif; padding: 24px; background: #faf7f2; color: #222; }'}
                  className="w-full resize-y rounded-xl border border-line bg-card px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none placeholder:text-ink-2/50 focus:border-accent"
                />
                <p className={cn(
                  'mt-1 px-0.5 text-[10px] tabular-nums',
                  decoyCss.length > MAX_DECOY_CODE.css ? 'text-red-500' : 'text-ink-2/70',
                )}>
                  {decoyCss.length} / {MAX_DECOY_CODE.css}
                </p>
              </SettingRow>
              <SettingRow label={t('security.decoyCodeJs')} stacked>
                <textarea
                  value={decoyJs}
                  onChange={(e) => setDecoyJs(e.target.value)}
                  onBlur={() => persistDecoy()}
                  rows={5}
                  spellCheck={false}
                  onKeyDown={(e) => insertTab(e, decoyJs, setDecoyJs)}
                  placeholder={"console.log('hello');"}
                  className="w-full resize-y rounded-xl border border-line bg-card px-3 py-2 font-mono text-xs leading-relaxed text-ink outline-none placeholder:text-ink-2/50 focus:border-accent"
                />
                <p className={cn(
                  'mt-1 px-0.5 text-[10px] tabular-nums',
                  decoyJs.length > MAX_DECOY_CODE.js ? 'text-red-500' : 'text-ink-2/70',
                )}>
                  {decoyJs.length} / {MAX_DECOY_CODE.js}
                </p>
              </SettingRow>
              <SettingRow label={t('security.decoyCodePreview')} stacked>
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                      // 预览用与服务端一致的限制（截断 / 去空 / 条数上限），
                      // 避免「预览正常、保存后不同」的错觉
                      const normalized = normalizeDecoyLook({
                        template: decoyTemplate,
                        title: decoyTitle,
                        subtitle: decoySubtitle,
                        items: decoyItems.split('\n'),
                        code: { html: decoyHtml, css: decoyCss, js: decoyJs },
                        hideLock: decoyHideLock,
                      });
                      setPreviewDoc(buildDecoyDocument(
                        normalized?.code ?? { html: '', css: '', js: '' },
                        decoyThemeVars(),
                      ));
                    }}
                      className="rounded-full bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent"
                    >
                      {t('security.decoyCodePreview')}
                    </button>
                    <button
                      type="button"
                      onClick={loadDecoySample}
                      className="rounded-full bg-surface-hi px-3 py-1.5 text-xs font-medium text-ink-2"
                    >
                      {t('security.decoyCodeSample')}
                    </button>
                    <div className="ml-auto flex items-center rounded-full bg-surface-hi p-0.5" role="group">
                      <button
                        type="button"
                        aria-pressed={previewPhone}
                        onClick={() => setPreviewPhone(true)}
                        className={cn(
                          'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                          previewPhone ? 'bg-card text-ink shadow-sm' : 'text-ink-2',
                        )}
                      >
                        {t('security.decoyPreviewPhone')}
                      </button>
                      <button
                        type="button"
                        aria-pressed={!previewPhone}
                        onClick={() => setPreviewPhone(false)}
                        className={cn(
                          'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                          !previewPhone ? 'bg-card text-ink shadow-sm' : 'text-ink-2',
                        )}
                      >
                        {t('security.decoyPreviewDesktop')}
                      </button>
                    </div>
                  </div>
                  {previewDoc && (
                    <div
                      className={cn(
                        'mx-auto w-full overflow-hidden rounded-xl border border-line bg-white transition-[max-width]',
                        previewPhone ? 'max-w-[320px]' : 'max-w-full',
                      )}
                    >
                      <iframe
                        title={t('security.decoyCodePreview')}
                        sandbox="allow-scripts"
                        referrerPolicy="no-referrer"
                        srcDoc={previewDoc}
                        className="h-64 w-full border-0 bg-white"
                      />
                    </div>
                  )}
                </div>
              </SettingRow>
            </>
          ) : (
            <>
              <SettingRow label={t('security.decoyTitleLabel')} stacked>
                <input
                  value={decoyTitle}
                  onChange={(e) => setDecoyTitle(e.target.value)}
                  onBlur={() => persistDecoy()}
                  maxLength={40}
                  placeholder={decoyDefaultTitle(decoyTemplate)}
                  className="w-full rounded-xl border border-line bg-card px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-2/60 focus:border-accent"
                />
              </SettingRow>

              <SettingRow label={t('security.decoySubtitleLabel')} stacked>
                <input
                  value={decoySubtitle}
                  onChange={(e) => setDecoySubtitle(e.target.value)}
                  onBlur={() => persistDecoy()}
                  maxLength={60}
                  placeholder={decoyDefaultSubtitle(decoyTemplate)}
                  className="w-full rounded-xl border border-line bg-card px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-2/60 focus:border-accent"
                />
              </SettingRow>

              {decoyTemplate !== 'voice' && (
                <SettingRow label={t('security.decoyItemsLabel')} stacked>
                  <textarea
                    value={decoyItems}
                    onChange={(e) => setDecoyItems(e.target.value)}
                    onBlur={() => persistDecoy()}
                    rows={4}
                    placeholder={decoyDefaultItems(decoyTemplate).join('\n')}
                    className="w-full resize-y rounded-xl border border-line bg-card px-3 py-2 text-sm leading-relaxed text-ink outline-none placeholder:text-ink-2/60 focus:border-accent"
                  />
                </SettingRow>
              )}
            </>
          )}

          <SettingRow label={t('security.decoyReset')}>
            <button
              type="button"
              onClick={resetDecoy}
              className="rounded-full bg-surface-hi px-3 py-1.5 text-xs font-medium text-ink-2"
            >
              {t('security.decoyReset')}
            </button>
          </SettingRow>
        </SettingsSection>
      )}

      {security.enabled && (
        <SettingsSection icon={Fingerprint} title={t('security.unlockSection')}>
          <SettingRow
            label={(
              <InfoTip
                label={t('security.biometric')}
                text={availability ? biometricLabel(availability) : t('security.biometricUnavailable')}
              />
            )}
          >
            <Switch
              aria-label={t('security.biometric')}
              checked={biometricOn}
              disabled={busy || !availability || (availability.android === 'none' && !availability.web && !availability.windows)}
              onCheckedChange={(value) => {
                if (value) void enableBiometric();
                else void disableBiometric();
              }}
            />
          </SettingRow>

          <SettingRow
            label={(
              <InfoTip
                label={t('security.recoveryCode')}
                text={security.hasRecovery ? t('security.recoverySet') : t('security.recoveryNotSet')}
              />
            )}
          >
            <button
              type="button"
              onClick={() => setRecoveryOpen(true)}
              className="flex items-center gap-1 rounded-full bg-accent-soft px-3 py-1.5 text-xs font-semibold text-accent"
            >
              <KeyRound size={12} />
              {security.hasRecovery ? t('security.recoveryRegenerate') : t('security.recoveryGenerate')}
            </button>
          </SettingRow>

          <SettingRow label={<InfoTip label={t('security.autoLock')} text={t('security.autoLockDesc')} />}>
            <span className="text-xs font-medium text-ink-2">{t('security.fiveMinutes')}</span>
          </SettingRow>
        </SettingsSection>
      )}

      {security.enabled && (
        <SettingsSection icon={EyeOff} title={t('security.privacyScreen')}>
          <SettingRow label={<InfoTip label={t('security.backgroundMask')} text={t('security.backgroundMaskDesc')} />}>
            <Switch
              aria-label={t('security.backgroundMask')}
              checked={security.privacy.backgroundMask}
              onCheckedChange={(value) => void setBackgroundMask(value)}
            />
          </SettingRow>
          {android && (
            <SettingRow label={<InfoTip label={t('security.secureScreen')} text={t('security.secureScreenDesc')} />}>
              <Switch
                aria-label={t('security.secureScreen')}
                checked={security.privacy.secureScreen}
                onCheckedChange={(value) => void setSecureScreen(value)}
              />
            </SettingRow>
          )}
        </SettingsSection>
      )}

      {security.enabled && android && (
        <SettingsSection icon={Smartphone} title={t('security.discreetMode')}>
          <SettingRow
            label={(
              <InfoTip
                label={t('security.discreetMode')}
                text={`${t('security.discreetModeDesc')}\n\n${t('security.discreetNotificationOff')}`}
                wide
              />
            )}
            stacked
          >
            <Select
              value={security.discreet}
              onValueChange={(value) => setPendingPreset(value as DiscreetPreset)}
            >
              <SelectTrigger
                aria-label={t('security.discreetMode')}
                className={cn(SELECT_TRIGGER_CLASS, 'w-full justify-between')}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(['normal', 'voiceNotes', 'vocalLog', 'audioJournal'] as DiscreetPreset[]).map((preset) => (
                  <SelectItem key={preset} value={preset}>
                    {t(PRESET_LABEL[preset])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingRow>
        </SettingsSection>
      )}

      <LockSetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} />
      <DisableLockDialog open={disableOpen} onClose={() => setDisableOpen(false)} />
      <ChangePinDialog open={changePinOpen} onClose={() => setChangePinOpen(false)} />
      <RecoveryCodeDialog open={recoveryOpen} onClose={() => setRecoveryOpen(false)} />
      <DuressPinDialog
        open={duressDialog != null}
        mode={duressDialog ?? 'set'}
        onClose={() => setDuressDialog(null)}
      />

      <AlertDialog open={wipeConfirm} onOpenChange={setWipeConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('security.duressWipeTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('security.duressWipeConfirm')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-500 text-white hover:bg-red-500/90"
              onClick={() => {
                setWipeConfirm(false);
                void setDuressWipe(true).catch(() => toast.error(t('security.changeFailed')));
              }}
            >
              {t('security.duressWipeAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={pendingPreset != null} onOpenChange={(value) => { if (!value) setPendingPreset(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('security.discreetSwitchTitle')}</AlertDialogTitle>
            <AlertDialogDescription>{t('security.discreetSwitchDesc')}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={() => void applyPreset()}>
              {t('security.discreetSwitchAction')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSubPage>
  );
}

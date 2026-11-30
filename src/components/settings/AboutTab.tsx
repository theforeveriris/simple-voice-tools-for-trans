/**
 * 关于（设置主视图的「关于」标签页）
 * - 开发者与贡献者：置顶，头像点击跳转其 GitHub 主页
 * - 应用简介：版本与隐私说明（免责声明在进入本页时自动弹窗）
 * - 文档：使用说明（参数说明书）+ 开发者文档（算法与架构，GitHub 源文件链接）
 */

import { useState } from 'react';
import { Activity, BookOpen, ChevronRight, HeartHandshake, Info, Code2, GraduationCap, ShieldCheck, MessageSquareWarning } from 'lucide-react';
import { AnimatePresence } from 'framer-motion';
import { DocSheet } from './DocSheet';
import { FeedbackDialog } from './FeedbackDialog';
import { t } from '@/i18n';
import type { DictKey } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import {
  DEV_DOC_SECTIONS, DEV_DOCS, PUBLIC_DOCS, USER_DOCS, docGithubUrl, loadDoc, loadPublicDoc, type DocEntry,
} from '@/lib/docs';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui';
import { SettingsSection } from './rows';

/** 可在应用内打开的文档（documentation/ 懒加载 或 public/ fetch） */
interface OpenDoc {
  /** 稳定标识（来源 + 文件名），用作 DocSheet key 与 loader 记忆 */
  key: string;
  /** 标题词条（渲染时翻译，跟随界面语言切换） */
  titleKey: DictKey;
  load: () => Promise<string>;
  githubUrl?: string;
}

function entryToDoc(e: DocEntry): OpenDoc {
  return {
    key: `repo:${e.file}`,
    titleKey: e.titleKey,
    load: () => loadDoc(e.file),
    githubUrl: docGithubUrl(e.file),
  };
}

const USER_OPEN_DOCS: OpenDoc[] = USER_DOCS.map(entryToDoc);
/** 开发者文档按 docs.ts 的分节拆成独立卡片块 */
const DEV_OPEN_DOC_SECTIONS = DEV_DOC_SECTIONS
  .map((section) => ({
    ...section,
    docs: DEV_DOCS
      .filter((doc) => doc.group && section.groups.includes(doc.group))
      .map(entryToDoc),
  }))
  .filter((section) => section.docs.length > 0);

/** 每个分节的图标 */
const DEV_SECTION_ICON: Record<string, typeof Code2> = {
  dev: Code2,
  algorithms: Activity,
  guides: BookOpen,
};

const GUIDE_DOC: OpenDoc = {
  key: `public:${PUBLIC_DOCS.guide.file}`,
  titleKey: PUBLIC_DOCS.guide.titleKey,
  load: () => loadPublicDoc(PUBLIC_DOCS.guide.file),
};

const PRIVACY_DOC: OpenDoc = {
  key: `public:${PUBLIC_DOCS.privacy.file}`,
  titleKey: PUBLIC_DOCS.privacy.titleKey,
  load: () => loadPublicDoc(PUBLIC_DOCS.privacy.file),
};

/** 文档列表：点击即在应用内打开（源文件入口移进查看器顶栏） */
function DocList({ docs, onOpen }: { docs: OpenDoc[]; onOpen: (doc: OpenDoc) => void }) {
  return (
    <>
      {docs.map((doc) => (
        <button
          key={doc.key}
          onClick={() => onOpen(doc)}
          className="flex w-full items-center justify-between gap-2 border-t border-black/[0.04] py-3 text-left text-sm font-medium text-ink transition-colors first:border-t-0 hover:text-accent"
        >
          <span className="flex min-w-0 items-center gap-2">
            <BookOpen size={14} className="shrink-0 text-accent" />
            <span className="truncate">{t(doc.titleKey)}</span>
          </span>
          <ChevronRight size={15} className="shrink-0 text-ink-2" />
        </button>
      ))}
    </>
  );
}

/** 开发者与贡献者名单（头像优先用 public/avatars 内置文件，缺失时回退 GitHub；点击跳转其主页） */
const DEVELOPERS = [{ name: '鸢尾 theforeveriris', handle: 'theforeveriris', avatar: 'theforeveriris.jpg' }];
const CONTRIBUTORS = [
  { name: 'HuLunTunTao', handle: 'HuLunTunTao', avatar: 'HuLunTunTao.jpg' },
  { name: 'OmachiriManbu', handle: 'omajili-manbu', avatar: 'omajili-manbu.jpg' },
];

function PersonRow({ person, roleKey }: {
  person: { name: string; handle: string; avatar?: string };
  roleKey: 'role.developer' | 'role.contributor';
}) {
  return (
    <a
      href={`https://github.com/${person.handle}`}
      target="_blank"
      rel="noreferrer"
      className="flex items-center gap-3 border-t border-black/[0.04] py-2.5 first:border-t-0"
    >
      <span className="relative grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-accent-soft">
        <span className="text-sm font-semibold text-on-accent-soft" aria-hidden>{person.name[0]}</span>
        <img
          // 内置头像随应用包分发，离线可用、无第三方请求（GitHub 头像直链在部分网络下很慢）
          src={person.avatar
            ? `${import.meta.env.BASE_URL}avatars/${person.avatar}`
            : `https://github.com/${person.handle}.png?size=80`}
          alt=""
          loading="lazy"
          decoding="async"
          className="absolute inset-0 size-full object-cover"
          onError={(e) => { e.currentTarget.style.display = 'none'; }}
        />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">{person.name}</span>
        <span className="block text-[11px] text-ink-2">{t(roleKey)}</span>
      </span>
      <ChevronRight size={15} className="shrink-0 text-ink-2" />
    </a>
  );
}

export function AboutTab() {
  useI18n();
  // 免责声明：每次进入关于标签页自动弹出（本组件随标签切换挂载/卸载）
  const [disclaimerOpen, setDisclaimerOpen] = useState(true);
  // 应用内文档查看器（使用说明 / 参数说明 / 开发文档 / 隐私政策）
  const [openDoc, setOpenDoc] = useState<OpenDoc | null>(null);
  // 问题反馈弹窗
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  return (
    <div className="flex flex-col gap-3.5">
      {/* 免责声明弹窗 */}
      <Dialog open={disclaimerOpen} onOpenChange={setDisclaimerOpen}>
        <DialogContent className="rounded-3xl border-0 bg-card sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-ink">{t('settings.disclaimerTitle')}</DialogTitle>
          </DialogHeader>
          <p className="text-xs leading-relaxed text-ink-2">{t('settings.aboutDisclaimer')}</p>
          <button
            onClick={() => setDisclaimerOpen(false)}
            className="mt-1 w-full rounded-full bg-accent py-2.5 text-sm font-medium text-on-accent transition-opacity hover:opacity-90"
          >
            {t('common.ok')}
          </button>
        </DialogContent>
      </Dialog>

      {/* 开发者与贡献者（置顶） */}
      <SettingsSection icon={HeartHandshake} title={t('settings.developers')}>
        {DEVELOPERS.map((p) => <PersonRow key={p.handle} person={p} roleKey="role.developer" />)}
        {CONTRIBUTORS.map((p) => <PersonRow key={p.handle} person={p} roleKey="role.contributor" />)}
      </SettingsSection>

      {/* 应用简介 */}
      <SettingsSection icon={Info} title={t('settings.intro')}>
        <div className="pt-1 text-xs leading-relaxed text-ink-2">
          <p className="text-sm font-semibold text-ink">Simple Voice Tool for Trans</p>
          <p className="mt-1">{t('settings.aboutVersion', { version: __APP_VERSION__ })}</p>
          <p className="mt-1">{t('settings.aboutPrivacy')}</p>
        </div>
      </SettingsSection>

      {/* 帮助与支持：使用说明 + 文档 + 隐私政策 + 问题反馈 */}
      <SettingsSection icon={GraduationCap} title={t('settings.helpSupport')}>
        <button
          onClick={() => setOpenDoc(GUIDE_DOC)}
          className="flex w-full items-center justify-between gap-2 border-t border-black/[0.04] py-3 text-left text-sm font-medium text-ink transition-colors first:border-t-0 hover:text-accent"
        >
          <span className="flex min-w-0 items-center gap-2">
            <BookOpen size={14} className="shrink-0 text-accent" />
            <span className="truncate">
              {t('settings.guideTitle')}
              <span className="ml-2 text-[11px] font-normal text-ink-2">{t('settings.guideDesc')}</span>
            </span>
          </span>
          <ChevronRight size={15} className="shrink-0 text-ink-2" />
        </button>
        <DocList docs={USER_OPEN_DOCS} onOpen={setOpenDoc} />
        <button
          onClick={() => setOpenDoc(PRIVACY_DOC)}
          className="flex w-full items-center justify-between gap-2 border-t border-black/[0.04] py-3 text-left text-sm font-medium text-ink transition-colors hover:text-accent"
        >
          <span className="flex min-w-0 items-center gap-2">
            <ShieldCheck size={14} className="shrink-0 text-accent" />
            <span className="truncate">{t('settings.privacyPolicy')}</span>
          </span>
          <ChevronRight size={15} className="shrink-0 text-ink-2" />
        </button>
        <button
          onClick={() => setFeedbackOpen(true)}
          className="flex w-full items-center justify-between gap-2 border-t border-black/[0.04] py-3 text-left text-sm font-medium text-ink transition-colors hover:text-accent"
        >
          <span className="flex min-w-0 items-center gap-2">
            <MessageSquareWarning size={14} className="shrink-0 text-accent" />
            <span className="truncate">{t('settings.feedback')}</span>
          </span>
          <ChevronRight size={15} className="shrink-0 text-ink-2" />
        </button>
      </SettingsSection>
      {DEV_OPEN_DOC_SECTIONS.map((section) => {
        const Icon = DEV_SECTION_ICON[section.key] ?? Code2;
        return (
          <SettingsSection key={section.key} icon={Icon} title={t(section.titleKey)}>
            <DocList docs={section.docs} onOpen={setOpenDoc} />
          </SettingsSection>
        );
      })}

      {/* 应用内文档查看器（AnimatePresence 让关闭时的退出淡出真正播放） */}
      <AnimatePresence>
        {openDoc && (
          <DocSheet
            key={openDoc.key}
            title={t(openDoc.titleKey)}
            load={openDoc.load}
            githubUrl={openDoc.githubUrl}
            onClose={() => setOpenDoc(null)}
          />
        )}
      </AnimatePresence>

      {/* 问题反馈弹窗 */}
      <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} />
    </div>
  );
}

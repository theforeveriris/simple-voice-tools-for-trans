/**
 * 组件样例库（开发 / 视觉回归用）
 *
 * 把 AI 可能生成的各类结构化组件（widget）与自由 HTML 组件（genui）
 * 集中渲染在一页，供截图回归比对样式与主题是否漂移。
 *
 * 入口：`/?gallery=1`（仅开发构建可见；生产构建不挂载）。
 */
import { useState } from 'react';
import { WidgetBlock } from '@/components/ai/WidgetBlock';
import { GenUiBlock } from '@/lib/assistantGenui';
import { parseWidgetText, type Widget } from '@/lib/assistantWidgets';
import { GALLERY_GENUI, GALLERY_WIDGETS } from '@/lib/assistantWidgetGallery';
import { createAssistantAction } from '@/lib/assistantActions';
import { useHistoryStore } from '@/store/useHistoryStore';
import { useStore } from '@/store/useStore';

export function WidgetGallery() {
  const settings = useStore((s) => s.settings);
  const records = useHistoryStore((s) => s.records);
  // 动作桥：宿主校验后的待确认操作（样例库里直接展示，验证「未确认前不生效」）
  const [pending, setPending] = useState<string | null>(null);
  const widgets = GALLERY_WIDGETS.map((entry) => ({
    name: entry.name,
    widget: parseWidgetText(entry.json) as Widget,
  }));
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-4 pb-32 pt-6">
      <h1 className="text-base font-semibold text-ink">组件样例库</h1>
      {pending && (
        <p data-gallery="pending-action" className="rounded-xl bg-accent-soft/60 px-3 py-2 text-[11px] text-ink">
          {pending}
        </p>
      )}
      {widgets.map(({ name, widget }) => (
        <section key={name} data-gallery={name}>
          <p className="mb-1 text-[10px] text-ink-2">{name}</p>
          <WidgetBlock widget={widget} />
        </section>
      ))}
      {GALLERY_GENUI.map((entry) => (
        <section key={entry.name} data-gallery={entry.name}>
          <p className="mb-1 text-[10px] text-ink-2">{entry.name}</p>
          <GenUiBlock
            html={entry.html}
            live={entry.live === true}
            lazy={false}
            onActionIntent={(intent) => {
              // 动作桥：宿主重新校验后给出待确认操作（组件本身无权直接改设置）
              const res = createAssistantAction(intent.kind, intent.args, { records, settings });
              setPending(res.action?.summary ?? null);
            }}
          />
        </section>
      ))}
    </div>
  );
}
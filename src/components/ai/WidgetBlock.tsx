/**
 * 结构化交互组件（widget）的宿主渲染
 *
 * 模型输出 JSON，宿主用 React 组件渲染：主题、可访问性、响应式、国际化
 * 都由宿主保证，不需要模型自己写 CSS。
 */
import { useState } from 'react';
import { t } from '@/i18n';
import { useI18n } from '@/i18n/hook';
import { cn } from '@/lib/utils';
import type { Widget, WidgetMetric } from '@/lib/assistantWidgets';

function toneClass(tone: 'neutral' | 'info' | 'success' | 'warning' | 'error'): string {
  switch (tone) {
    case 'info':
      return 'bg-sky-500/10 text-sky-700 dark:text-sky-300';
    case 'success':
      return 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300';
    case 'warning':
      return 'bg-amber-500/10 text-amber-700 dark:text-amber-300';
    case 'error':
      return 'bg-red-500/10 text-red-600 dark:text-red-400';
    default:
      return 'bg-surface-hi text-ink-2';
  }
}

function MetricCell({ metric }: { metric: WidgetMetric }) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-xl border border-line/60 px-2.5 py-2',
        metric.emphasis ? 'bg-accent-soft/50' : 'bg-surface-hi/50',
      )}
    >
      <p className="truncate text-[10px] text-ink-2">{metric.label}</p>
      <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-ink">
        {metric.value}
        {metric.unit && <span className="ml-0.5 text-[10px] font-normal text-ink-2">{metric.unit}</span>}
      </p>
    </div>
  );
}

function MetricsBody({ widget }: { widget: Widget }) {
  const metrics = widget.metrics ?? [];
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
      {metrics.map((metric, index) => (
        <MetricCell key={`${metric.label}-${index}`} metric={metric} />
      ))}
    </div>
  );
}

function SliderBody({ widget }: { widget: Widget }) {
  const { min, max, step, value, label, unit } = widget.slider ?? { min: 0, max: 100 };
  const [current, setCurrent] = useState(value ?? min);
  const textId = `widget-slider-${label ?? 'v'}`;
  return (
    <div className="min-w-0">
      {label && (
        <label htmlFor={textId} className="mb-1 block truncate text-[11px] text-ink-2">
          {label}
        </label>
      )}
      <div className="flex items-center gap-2.5">
        <input
          id={textId}
          type="range"
          min={min}
          max={max}
          step={step}
          value={current}
          aria-label={label ?? t('assistant.widgetSlider')}
          onChange={(e) => setCurrent(Number(e.target.value))}
          className="min-w-0 flex-1 accent-accent"
        />
        <output htmlFor={textId} className="shrink-0 text-xs font-medium tabular-nums text-ink">
          {current}
          {unit && <span className="ml-0.5 text-[10px] font-normal text-ink-2">{unit}</span>}
        </output>
      </div>
    </div>
  );
}

function SwitchBody({ widget }: { widget: Widget }) {
  const { label, checked: initial } = widget.switch ?? {};
  const [on, setOn] = useState(initial === true);
  return (
    <label className="flex min-w-0 items-center justify-between gap-3">
      <span className="min-w-0 flex-1 truncate text-[11px] text-ink-2">{label ?? t('assistant.widgetSwitch')}</span>
      <input
        type="checkbox"
        checked={on}
        aria-label={label ?? t('assistant.widgetSwitch')}
        onChange={(e) => setOn(e.target.checked)}
        className="size-4 shrink-0 accent-accent"
      />
    </label>
  );
}

function SegmentedBody({ widget }: { widget: Widget }) {
  const options = widget.segmented?.options ?? [];
  const [value, setValue] = useState(widget.segmented?.value ?? options[0]?.id ?? '');
  const label = widget.segmented?.label;
  return (
    <div className="min-w-0">
      {label && <p className="mb-1 truncate text-[11px] text-ink-2">{label}</p>}
      <div role="group" aria-label={label ?? t('assistant.widgetSegmented')} className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === value}
            onClick={() => setValue(option.id)}
            className={cn(
              'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
              option.id === value
                ? 'bg-accent text-on-accent'
                : 'bg-surface-hi text-ink-2 hover:text-ink',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function TableBody({ widget }: { widget: Widget }) {
  const { columns, rows } = widget.table ?? { columns: [], rows: [] };
  return (
    <div className="oc-table overflow-x-auto rounded-xl border border-line/60">
      <table className="w-full text-[11px]">
        <thead>
          <tr className="border-b border-line/60 bg-surface-hi/50">
            {columns.map((column, index) => (
              <th key={`${column}-${index}`} scope="col" className="px-2.5 py-1.5 text-left font-medium text-ink-2">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`r-${rowIndex}`} className="border-b border-line/40 last:border-b-0">
              {row.map((cell, cellIndex) => (
                <td key={`c-${cellIndex}`} className="px-2.5 py-1.5 align-top text-ink">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NoteBody({ widget }: { widget: Widget }) {
  const note = widget.note;
  if (!note) return null;
  return (
    <p className={cn('rounded-xl px-2.5 py-2 text-[11px] leading-relaxed', toneClass(note.tone ?? 'neutral'))}>
      {note.text}
    </p>
  );
}

/** 按类型分发到各自的子组件（每个子组件自己管 hook，避免条件调用） */
function WidgetBody({ widget }: { widget: Widget }) {
  switch (widget.type) {
    case 'metrics':
      return <MetricsBody widget={widget} />;
    case 'slider':
      return <SliderBody widget={widget} />;
    case 'switch':
      return <SwitchBody widget={widget} />;
    case 'segmented':
      return <SegmentedBody widget={widget} />;
    case 'table':
      return <TableBody widget={widget} />;
    case 'note':
      return <NoteBody widget={widget} />;
    default:
      return null;
  }
}

export function WidgetBlock({ widget }: { widget: Widget }) {
  useI18n();
  return (
    <div className="my-3 rounded-2xl bg-card p-3 shadow-[0_2px_10px_rgba(28,25,45,0.05)]">
      {widget.title && (
        <p className="mb-2 truncate text-[13px] font-semibold text-ink">{widget.title}</p>
      )}
      {widget.description && (
        <p className="mb-2 text-[11px] leading-relaxed text-ink-2">{widget.description}</p>
      )}
      <WidgetBody widget={widget} />
    </div>
  );
}

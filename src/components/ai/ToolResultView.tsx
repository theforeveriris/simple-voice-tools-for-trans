/**
 * 工具结果的结构化视图（宿主原生渲染）
 *
 * 工具算出的数字由站点直接渲染成表格 / 指标卡，模型只负责解释，
 * 不必（也不该）自己再抄一遍——既省 token，也更难编造数字。
 */
import type { AssistantToolView } from '@/lib/assistantTools';
import { t } from '@/i18n';
import { cn } from '@/lib/utils';

export function ToolResultView({ view }: { view: AssistantToolView }) {
  if (view.kind === 'metrics') {
    return (
      <div className="my-3 rounded-2xl bg-card p-3 shadow-[0_2px_10px_rgba(28,25,45,0.05)]">
        <p className="mb-2 truncate text-[13px] font-semibold text-ink">{view.title}</p>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {view.metrics.map((metric, index) => (
            <div
              key={`${metric.label}-${index}`}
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
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="my-3 rounded-2xl bg-card p-3 shadow-[0_2px_10px_rgba(28,25,45,0.05)]">
      <div className="oc-table overflow-x-auto rounded-xl border border-line/60">
        <table className="w-full text-[11px]">
          <thead>
            <tr className="border-b border-line/60 bg-surface-hi/50">
              {view.columns.map((column, index) => (
                <th key={`${column}-${index}`} scope="col" className="px-2.5 py-1.5 text-left font-medium text-ink-2">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row, rowIndex) => (
              <tr key={`r-${rowIndex}`} className="border-b border-line/40 last:border-b-0">
                {row.map((cell, cellIndex) => (
                  <td key={`c-${cellIndex}`} className="px-2.5 py-1.5 align-top tabular-nums text-ink">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {view.rows.length < view.recordIds.length && (
        <p className="mt-1.5 text-[10px] text-ink-2">
          {t('assistant.toolTableMore', { n: view.recordIds.length - view.rows.length })}
        </p>
      )}
    </div>
  );
}

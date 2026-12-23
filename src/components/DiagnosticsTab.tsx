import React, { useMemo, useState } from 'react';
import { Copy, Search, Terminal, Trash2 } from 'lucide-react';
import { DiagnosticLogEntry } from '@shared/types';

interface DiagnosticsTabProps {
  logs: DiagnosticLogEntry[];
  onClearLogs: () => void;
  onCopyLogs: (formattedText: string) => void;
}

type SourceFilter = 'all' | 'cli' | 'carrier' | 'benchmark' | 'system';

const SOURCE_LABELS: Record<SourceFilter, string> = {
  all: 'همه',
  cli: 'Windscribe CLI',
  carrier: 'تشخیص اپراتور',
  benchmark: 'اسکن و پینگ',
  system: 'سیستم',
};

function formatTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('en-GB', { hour12: false });
  } catch {
    return iso;
  }
}

export const DiagnosticsTab: React.FC<DiagnosticsTabProps> = ({
  logs,
  onClearLogs,
  onCopyLogs,
}) => {
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>('all');
  const [query, setQuery] = useState('');

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...logs]
      .reverse()
      .filter((entry) => {
        if (sourceFilter !== 'all' && entry.source !== sourceFilter) return false;
        if (!q) return true;
        return (
          entry.title.toLowerCase().includes(q) ||
          (entry.command ?? '').toLowerCase().includes(q) ||
          (entry.detail ?? '').toLowerCase().includes(q)
        );
      });
  }, [logs, sourceFilter, query]);

  const handleCopyAll = () => {
    const text = [...filteredLogs]
      .reverse()
      .map((entry) => {
        const header = `[${entry.timestamp}] [${entry.source.toUpperCase()}] [${entry.level.toUpperCase()}] ${entry.title}`;
        const cmd = entry.command ? `  CMD: ${entry.command}` : '';
        const meta = [
          entry.exitCode !== undefined && entry.exitCode !== null ? `exit=${entry.exitCode}` : '',
          entry.durationMs !== undefined ? `${entry.durationMs}ms` : '',
        ]
          .filter(Boolean)
          .join(' | ');
        const detail = entry.detail ? `  ${entry.detail.replace(/\n/g, '\n  ')}` : '';
        return [header, cmd, meta ? `  META: ${meta}` : '', detail].filter(Boolean).join('\n');
      })
      .join('\n\n');
    onCopyLogs(text);
  };

  return (
    <div className="h-full flex flex-col gap-3 pb-4 animate-fade-slide">
      {/* Toolbar */}
      <div className="fluent-card p-3.5 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {(Object.keys(SOURCE_LABELS) as SourceFilter[]).map((src) => {
            const active = sourceFilter === src;
            return (
              <button
                key={src}
                type="button"
                onClick={() => setSourceFilter(src)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors ${
                  active
                    ? 'bg-[#2563EB] text-white border-[#2563EB]'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-300 dark:bg-[#0B1120] dark:text-slate-300 dark:border-[#1F2937]'
                }`}
              >
                {SOURCE_LABELS[src]}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
          <div className="relative flex-1 sm:w-56">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="جستجو در لاگ‌ها..."
              className="fluent-input w-full pr-8 py-1.5 text-xs"
            />
          </div>

          <button
            id="btn-copy-logs"
            type="button"
            disabled={filteredLogs.length === 0}
            onClick={handleCopyAll}
            className="fluent-btn-secondary py-1.5 px-3 text-xs shrink-0"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>کپی لاگ‌ها</span>
          </button>

          <button
            id="btn-clear-logs"
            type="button"
            disabled={logs.length === 0}
            onClick={onClearLogs}
            className="fluent-btn-secondary py-1.5 px-3 text-xs shrink-0 hover:text-rose-500"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>پاک کردن</span>
          </button>
        </div>
      </div>

      {/* Terminal Console Panel */}
      <div className="flex-1 min-h-[380px] rounded-xl border border-slate-300 dark:border-[#1F2937] bg-[#070B14] text-slate-200 overflow-hidden flex flex-col shadow-fluent">
        <div className="px-4 py-2 border-b border-[#1F2937] bg-[#0B1120] flex items-center justify-between text-[11px] text-slate-400 shrink-0">
          <div className="flex items-center gap-2">
            <Terminal className="w-3.5 h-3.5 text-blue-400" />
            <span>خروجی زنده دستورات windscribe-cli، سرویس‌های تشخیص IP و تست تونل HTTP 204</span>
          </div>
          <span className="font-mono-ltr text-slate-500">{filteredLogs.length} entries</span>
        </div>

        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 selectable">
          {filteredLogs.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-slate-500 text-xs py-12">
              <Terminal className="w-7 h-7 mb-2 opacity-50" />
              <span>لاگی برای نمایش وجود ندارد.</span>
            </div>
          ) : (
            filteredLogs.map((entry) => {
              const levelAccent = {
                info: 'border-blue-500/40 text-blue-300 bg-blue-500/10',
                success: 'border-emerald-500/40 text-emerald-300 bg-emerald-500/10',
                warn: 'border-amber-500/40 text-amber-300 bg-amber-500/10',
                error: 'border-rose-500/40 text-rose-300 bg-rose-500/10',
              }[entry.level];

              return (
                <div
                  key={entry.id}
                  className="rounded-lg border border-[#1E293B] bg-[#0C1322]/90 p-3 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono-ltr text-[10px] font-semibold uppercase ${levelAccent}`}
                      >
                        {entry.source}
                      </span>
                      <span className="text-xs font-medium text-slate-100 truncate">
                        {entry.title}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono-ltr text-[11px] text-slate-400 shrink-0">
                      {entry.exitCode !== undefined && entry.exitCode !== null && (
                        <span
                          className={
                            entry.exitCode === 0 ? 'text-emerald-400' : 'text-rose-400'
                          }
                        >
                          exit:{entry.exitCode}
                        </span>
                      )}
                      {entry.durationMs !== undefined && (
                        <span className="text-slate-400">{entry.durationMs}ms</span>
                      )}
                      <span className="text-slate-500">{formatTime(entry.timestamp)}</span>
                    </div>
                  </div>

                  {entry.command && (
                    <div className="font-mono-ltr text-left text-[11px] text-blue-300 bg-[#070B14] rounded px-2.5 py-1 border border-[#1F2937] overflow-x-auto">
                      $ {entry.command}
                    </div>
                  )}

                  {entry.detail && (
                    <pre className="font-mono-ltr text-left text-[11px] leading-relaxed text-slate-300 whitespace-pre-wrap break-all bg-[#070B14]/70 rounded px-2.5 py-1.5 border border-[#1F2937]/70 max-h-48 overflow-y-auto">
                      {entry.detail}
                    </pre>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};

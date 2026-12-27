import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, ShieldAlert, Wrench, XCircle } from 'lucide-react';
import type { ToolTraceEntry } from '../types';

interface Props {
  traces: ToolTraceEntry[];
}

export const ToolTraceCard: React.FC<Props> = ({ traces }) => {
  const [open, setOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  if (!traces || traces.length === 0) return null;

  const totalMs = traces.reduce((s, t) => s + t.durationMs, 0);
  const alertCount = traces.filter((t) => t.securityAlert).length;

  return (
    <div className="mb-2.5 rounded-xl border border-[#EAE3DA] bg-[#FAF6F0] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-[#F3ECE2] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Wrench className="w-3.5 h-3.5 text-[#FF5200] shrink-0" />
          <span className="font-semibold text-[#3C3630] truncate">
            {traces.length} MCP tool call{traces.length > 1 ? 's' : ''}
          </span>
          <span className="font-mono text-[11px] text-[#857C72] hidden sm:inline">
            {traces.map((t) => t.toolName).join(' → ')}
          </span>
          {alertCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#FEF6E6] border border-[#F5D79E] px-2 py-0.5 text-[10px] font-semibold text-[#A16207]">
              <ShieldAlert className="w-3 h-3" />
              {alertCount} guardrail
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0 text-[#857C72] font-mono text-[11px]">
          <span>{totalMs}ms</span>
          {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </div>
      </button>

      {open && (
        <div className="border-t border-[#EAE3DA] divide-y divide-[#EFE9E1] bg-white">
          {traces.map((t) => {
            const isExp = expandedId === t.id;
            return (
              <div key={t.id} className="px-3 py-2 text-xs">
                <button
                  type="button"
                  onClick={() => setExpandedId(isExp ? null : t.id)}
                  className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {t.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#0F8A5F] shrink-0" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5 text-[#C9362C] shrink-0" />
                    )}
                    <span className="font-mono font-medium text-[#181614]">{t.toolName}</span>
                    <span className="text-[#6B645C] truncate">{t.summary}</span>
                  </div>
                  <span className="font-mono text-[10px] text-[#857C72] shrink-0">{t.durationMs}ms</span>
                </button>
                {t.securityAlert && (
                  <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-md bg-[#FEF6E6] border border-[#F5D79E] px-2 py-0.5 text-[11px] font-medium text-[#92400E]">
                    <ShieldAlert className="w-3 h-3" />
                    {t.securityAlert}
                  </div>
                )}
                {isExp && (
                  <div className="mt-2 space-y-1.5">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-[#857C72] mb-0.5">
                        Arguments
                      </div>
                      <pre className="font-mono text-[11px] bg-[#FAF6F0] rounded-lg p-2 overflow-x-auto text-[#3C3630]">
                        {JSON.stringify(t.args, null, 2)}
                      </pre>
                    </div>
                    {t.result !== undefined && (
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-[#857C72] mb-0.5">
                          Response
                        </div>
                        <pre className="font-mono text-[11px] bg-[#FAF6F0] rounded-lg p-2 max-h-48 overflow-auto text-[#3C3630]">
                          {JSON.stringify(t.result, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};


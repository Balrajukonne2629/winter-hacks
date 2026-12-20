import React from 'react';
import { AlertCircle, CheckCircle2, Loader2, Minus } from 'lucide-react';

function NodeGlyph({ status }) {
  if (status === 'done') {
    return <CheckCircle2 className="h-4 w-4 text-[var(--color-cardamom)] shrink-0" />;
  }
  if (status === 'active') {
    return <Loader2 className="h-4 w-4 text-[var(--color-saffron)] animate-spin shrink-0" />;
  }
  if (status === 'error') {
    return <AlertCircle className="h-4 w-4 text-[var(--color-chili)] shrink-0" />;
  }
  if (status === 'skipped') {
    return <Minus className="h-3.5 w-3.5 text-[var(--color-cream-muted)] shrink-0" />;
  }
  return <span className="h-2.5 w-2.5 rounded-full bg-[var(--color-hearth-line-strong)] shrink-0" />;
}

export default function PipelineStepper({ steps }) {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="AWS processing pipeline status"
      className="pt-4 mt-4 border-t border-[var(--color-hearth-line)]"
    >
      <ol className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        {steps.map((step, index) => {
          const isError = step.status === 'error';
          const isDone = step.status === 'done';
          const isActive = step.status === 'active';
          const statusLabel =
            step.status === 'done'
              ? 'Complete'
              : step.status === 'active'
              ? 'Running'
              : step.status === 'error'
              ? 'Blocked / Error'
              : step.status === 'skipped'
              ? 'Skipped'
              : 'Waiting';

          return (
            <li key={step.id} className="flex items-start gap-2.5 min-w-0">
              <div className="mt-0.5 flex items-center justify-center w-5 h-5 shrink-0">
                <NodeGlyph status={step.status} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-mono text-[11px] tabular-nums text-[var(--color-cream-muted)]">
                    {index + 1}.
                  </span>
                  <p
                    className={`text-[13px] font-medium truncate ${
                      isError
                        ? 'text-[#ffb4b4]'
                        : isDone
                        ? 'text-[var(--color-cream)]'
                        : isActive
                        ? 'text-[var(--color-saffron-bright)]'
                        : 'text-[var(--color-cream-muted)]'
                    }`}
                  >
                    {step.label}
                  </p>
                </div>
                <p
                  className={`text-xs leading-snug mt-0.5 font-mono break-words ${
                    isError
                      ? 'text-[var(--color-chili)]'
                      : 'text-[var(--color-cream-muted)]'
                  }`}
                  title={step.note || `${statusLabel} — ${step.detail}`}
                >
                  {step.note || (step.status === 'idle' ? step.detail : `${statusLabel} · ${step.detail}`)}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

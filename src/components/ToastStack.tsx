import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export interface ToastItem {
  id: string;
  type: 'success' | 'info' | 'warn' | 'error';
  message: string;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export const ToastStack: React.FC<ToastStackProps> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 left-4 z-50 flex flex-col gap-2 max-w-md pointer-events-none"
      aria-live="polite"
      aria-relevant="additions"
    >
      {toasts.map((toast) => {
        const styleMap = {
          success:
            'border-emerald-500/40 bg-emerald-50 text-emerald-900 dark:bg-[#0D211B] dark:text-emerald-200',
          info: 'border-blue-500/40 bg-blue-50 text-blue-900 dark:bg-[#0F1B33] dark:text-blue-200',
          warn: 'border-amber-500/40 bg-amber-50 text-amber-900 dark:bg-[#231B0B] dark:text-amber-200',
          error: 'border-rose-500/40 bg-rose-50 text-rose-900 dark:bg-[#251015] dark:text-rose-200',
        }[toast.type];

        const Icon = {
          success: CheckCircle2,
          info: Info,
          warn: AlertTriangle,
          error: XCircle,
        }[toast.type];

        return (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            aria-live={toast.type === 'error' ? 'assertive' : 'polite'}
            className={`pointer-events-auto animate-fade-slide flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium shadow-lg backdrop-blur-md ${styleMap}`}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5" />
            <p className="leading-relaxed flex-1">{toast.message}</p>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="opacity-60 hover:opacity-100 transition-opacity mt-0.5"
              aria-label="بستن پیام"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};

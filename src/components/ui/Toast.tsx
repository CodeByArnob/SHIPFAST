import { AnimatePresence, motion } from "motion/react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useAppStore } from "../../stores/appStore";

export function ToastStack() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  return (
    <div
      className="fixed bottom-10 right-4 z-50 flex flex-col gap-2 w-80 pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 400, damping: 28 }}
            className="pointer-events-auto glass-surface-modal rounded-[var(--radius-md)] p-3 flex items-start gap-2.5"
          >
            {toast.tone === "success" && (
              <CheckCircle2 className="w-4 h-4 text-[var(--status-success)] shrink-0 mt-0.5" />
            )}
            {toast.tone === "danger" && (
              <AlertCircle className="w-4 h-4 text-[var(--status-danger)] shrink-0 mt-0.5" />
            )}
            {toast.tone === "info" && (
              <Info className="w-4 h-4 text-[var(--status-info)] shrink-0 mt-0.5" />
            )}
            <div className="flex-1 min-w-0">
              <p className="text-xs font-semibold text-[var(--text-primary)]">{toast.title}</p>
              {toast.message && (
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5 break-words">
                  {toast.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

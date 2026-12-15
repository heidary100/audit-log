import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils.js';

export interface CopyButtonProps {
  readonly value: string;
  readonly label: string;
  readonly copiedLabel: string;
  readonly className?: string;
}

/**
 * Read-only clipboard copy affordance with accessible live-region feedback.
 * Fails silently without logging any copied identifier or payload value when
 * clipboard access is unavailable.
 */
export function CopyButton({
  value,
  label,
  copiedLabel,
  className,
}: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function handleCopy() {
    try {
      const clipboard = navigator.clipboard;
      if (clipboard === undefined) return;
      await clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1_800);
    } catch {
      // Clipboard denied or unavailable; never log the value or crash the view.
      setCopied(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => void handleCopy()}
        aria-label={copied ? copiedLabel : label}
        title={copied ? copiedLabel : label}
        className={cn(
          'inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border border-transparent text-muted-foreground transition-colors hover:border-border hover:bg-surface-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          copied && 'border-success/40 bg-success/10 text-success',
          className,
        )}
      >
        {copied ? (
          <Check width={14} height={14} aria-hidden="true" />
        ) : (
          <Copy width={14} height={14} aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? copiedLabel : ''}
      </span>
    </>
  );
}

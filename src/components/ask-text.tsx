'use client';

import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { Button, Modal } from './client';
import { Field, Input, Textarea } from './form';

/**
 * Ask the owner for a short text (a reason, a name) in the app's own dialog.
 *
 * Owner report (2026-12-20: “Approve despite review reasons…” did nothing): the desktop app (Electron) does not
 * support the browser's window.prompt(); it returns nothing, so the button looked dead. Every such question uses this
 * dialog instead (tests/unit/no-window-prompt.test.ts keeps window.prompt out of the app).
 */
export interface AskTextOptions {
  title: ReactNode;
  description?: ReactNode;
  label: string;
  placeholder?: string;
  initial?: string;
  confirmLabel?: string;
  /** A longer answer (a reason): several lines. */
  multiline?: boolean;
  /** Fewest characters accepted (the server checks the same). */
  minLength?: number;
}

export function useAskText(): { ask: (options: AskTextOptions) => Promise<string | null>; dialog: ReactNode } {
  const [open, setOpen] = useState<AskTextOptions | null>(null);
  const [value, setValue] = useState('');
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const id = useId();

  const ask = useCallback(
    (options: AskTextOptions) =>
      new Promise<string | null>((resolve) => {
        resolver.current?.(null);
        resolver.current = resolve;
        setValue(options.initial ?? '');
        setOpen(options);
      }),
    [],
  );
  const finish = (result: string | null) => {
    resolver.current?.(result);
    resolver.current = null;
    setOpen(null);
  };
  const min = open?.minLength ?? 1;
  const ok = value.trim().length >= min;

  const dialog = (
    <Modal
      open={Boolean(open)}
      onClose={() => finish(null)}
      title={open?.title ?? ''}
      description={open?.description}
      width={520}
      footer={
        <>
          <Button variant="ghost" onClick={() => finish(null)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!ok} onClick={() => finish(value.trim())}>
            {open?.confirmLabel ?? 'OK'}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ok) finish(value.trim());
        }}
      >
        <Field label={open?.label ?? ''} htmlFor={`${id}-text`} help={min > 1 ? `At least ${min} characters.` : undefined}>
          {open?.multiline ? (
            <Textarea
              id={`${id}-text`}
              rows={3}
              autoFocus
              value={value}
              placeholder={open?.placeholder}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ok) finish(value.trim());
              }}
            />
          ) : (
            <Input id={`${id}-text`} autoFocus value={value} placeholder={open?.placeholder} onChange={(e) => setValue(e.target.value)} />
          )}
        </Field>
      </form>
    </Modal>
  );
  return { ask, dialog };
}

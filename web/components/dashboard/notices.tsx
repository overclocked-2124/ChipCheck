"use client";

import { Button } from "@/components/base/buttons/button";
import type { NanoPin } from "@/lib/contract";

/** The backend refused an output-pin change because the fault profile uses that pin. */
export function PinConflictNotice({ pin, message, onReset, onKeep }: { pin: NanoPin; message: string; onReset: () => void; onKeep: () => void }) {
  return (
    <section role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4">
      <p className="min-w-0 max-w-[72ch] text-body-regular">
        <span className="text-body-semibold">Output pin not changed. </span>
        {message}. Reset the fault profile to the general default to use {pin} as the output pin, or keep the current pin.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="small" onClick={onReset}>Reset profile and use {pin}</Button>
        <Button size="small" variant="secondary" onClick={onKeep}>Keep current pin</Button>
      </div>
    </section>
  );
}

export function InfoNotice({ children, onDismiss }: { children: React.ReactNode; onDismiss: () => void }) {
  return (
    <section role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-border-button-default bg-background-secondary-default p-4">
      <p className="min-w-0 max-w-[72ch] text-body-regular">{children}</p>
      <Button size="small" variant="secondary" onClick={onDismiss}>Dismiss</Button>
    </section>
  );
}

import type { ReactNode } from "react";
import { cx } from "@/utils/cx";

/** A card with a plain title, an optional line saying how to read it, and an optional control. */
export function Panel({ title, description, action, className, children }: { title: string; description?: ReactNode; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx("flex min-w-0 flex-col gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-5", className)}>
      <header className="flex min-h-8 flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 max-w-[72ch]">
          <h3 className="text-headline-semibold">{title}</h3>
          {description && <p className="mt-0.5 text-body-regular text-text-secondary">{description}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

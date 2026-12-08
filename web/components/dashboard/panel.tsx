import type { ReactNode } from "react";
import { cx } from "@/utils/cx";

export function Panel({ title, action, className, children }: { title: string; action?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx("flex min-w-0 flex-col gap-4 rounded-3xl border border-border-button-default bg-background-primary-default p-5", className)}>
      <header className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <h2 className="text-headline-medium">{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}

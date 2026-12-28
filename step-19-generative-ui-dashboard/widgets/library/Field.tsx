import type { ReactNode } from "react";

// One labelled input. grow: it takes the space that is left in its row.
export function Field({ label, grow, className = "", children }: { label: string; grow?: boolean; className?: string; children: ReactNode }) {
  return <label className={`field ${grow ? "grow" : ""} ${className}`}>{label}{children}</label>;
}

/*
 * Pourwright — Section component.
 * A panel card: monospace eyebrow, sentence-case title, then children.
 * Implemented as a disabled-aware fieldset (native disabled attribute so
 * controls are announced as disabled and cannot be activated); the group
 * name comes from the title via aria-labelledby.
 * No remote assets, no dependencies.
 */

import type { ReactNode } from "react";

export interface SectionProps {
  /** Monospace uppercase eyebrow, e.g. "PARTING". */
  eyebrow: string;
  /** Sentence-case panel title, e.g. "Orient". */
  label: string;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}

export default function Section({
  eyebrow,
  label,
  disabled = false,
  children,
  className,
}: SectionProps) {
  const titleId = `panel-${label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <fieldset
      className={`section${className ? ` ${className}` : ""}`}
      disabled={disabled}
      aria-labelledby={titleId}
    >
      <div className="eyebrow">{eyebrow}</div>
      <h2 className="panel-title" id={titleId}>
        {label}
      </h2>
      <div className="rows">{children}</div>
    </fieldset>
  );
}

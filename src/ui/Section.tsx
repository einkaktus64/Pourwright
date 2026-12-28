/*
 * Pourwright — Section component.
 * A fieldset with a sentence-case legend, disabled-aware (native disabled
 * attribute + opacity so controls are announced as disabled and cannot be
 * activated). Used for the Mold and Preview fieldsets.
 * No remote assets, no dependencies.
 */

import type { ReactNode } from "react";

export interface SectionProps {
  label: string;
  disabled?: boolean;
  children: ReactNode;
  className?: string;
}

export default function Section({
  label,
  disabled = false,
  children,
  className,
}: SectionProps) {
  return (
    <fieldset
      className={`section${className ? ` ${className}` : ""}`}
      disabled={disabled}
    >
      <legend>{label}</legend>
      {children}
    </fieldset>
  );
}

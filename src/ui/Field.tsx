/*
 * Pourwright — Field component.
 * A label + input wrapper used for number inputs (and other labelled
 * controls). Keeps the label/input association via htmlFor/id.
 * No remote assets, no dependencies.
 */

import type { ReactNode } from "react";

export interface FieldProps {
  /** Accessible label, rendered above the input. Omit for self-labelled
   *  controls (e.g. checkboxes) that wrap their own input. */
  label?: string;
  /** id forwarded to the label's htmlFor and the input's id. */
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}

export default function Field({
  label,
  htmlFor,
  children,
  className,
}: FieldProps) {
  return (
    <div className={`field${className ? ` ${className}` : ""}`}>
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
    </div>
  );
}

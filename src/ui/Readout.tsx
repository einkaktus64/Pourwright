/*
 * Pourwright — Readout component.
 * Description list of stats: dt labels in the accent text colour
 * (--accent-text: #0f766e light / #14b8a6 dark), dd values in tabular
 * figures for glanceable, non-jittering numbers.
 * No remote assets, no dependencies.
 */

import type { ReactNode } from "react";

export interface ReadoutItem {
  label: string;
  value: string | number;
}

export interface ReadoutProps {
  items: ReadoutItem[];
  className?: string;
}

export default function Readout({ items, className }: ReadoutProps) {
  return (
    <dl className={`readout${className ? ` ${className}` : ""}`}>
      {items.map((item, index) => (
        <React.Fragment key={item.label + String(index)}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

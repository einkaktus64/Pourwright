/*
 * Pourwright — Slider component.
 * Range input with a label + live value on one line (fixes the old
 * "Parting offset0.00 mm" run-together defect). Styled track (6px, --border),
 * 16×16 thumb (--accent), and --focus-ring focus indicator.
 * No remote assets, no dependencies.
 */

import type {
  ChangeEvent,
  InputHTMLAttributes,
} from "react";

export interface SliderProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "value"> {
  label: string;
  /** Live value text shown next to the label (e.g. "0.00 mm"). */
  valueLabel: string;
  /** id for the range input, used by the label's htmlFor. */
  htmlFor?: string;
  min: number | string;
  max: number | string;
  step: number | string;
  value: number | string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  className?: string;
}

export default function Slider({
  label,
  valueLabel,
  htmlFor,
  min,
  max,
  step,
  value,
  onChange,
  disabled,
  className,
  ...props
}: SliderProps) {
  const id = htmlFor ?? "slider";
  return (
    <div className={`slider${className ? ` ${className}` : ""}`}>
      <label htmlFor={id} className="slider-label">
        <span>{label}</span>
        <output>{valueLabel}</output>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={onChange}
        disabled={disabled}
        {...props}
      />
    </div>
  );
}

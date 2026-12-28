/*
 * Pourwright — Button component.
 * Accent-filled primary and outline secondary variants, disabled state,
 * focus ring handled by styles.css (:focus-visible → var(--focus-ring)).
 * No remote assets, no dependencies.
 */

import type { ButtonHTMLAttributes } from "react";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary";
}

export default function Button({
  className,
  variant = "primary",
  disabled,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      className={`button button--${variant}${className ? ` ${className}` : ""}`}
      disabled={disabled}
      {...props}
    >
      {children}
    </button>
  );
}

/*
 * Pourwright — Banner component.
 * Error (role="alert") and warning (role="status") banners with full
 * background tint, text colour, 1px border, no radius. Colour is never the
 * only meaning — banners carry plain-language text.
 * No remote assets, no dependencies.
 */

import type { ReactNode } from "react";

export type BannerType = "error" | "warning";

export interface BannerProps {
  type?: BannerType;
  children: ReactNode;
  className?: string;
}

export default function Banner({
  type = "warning",
  children,
  className,
}: BannerProps) {
  return (
    <div
      className={`banner banner--${type}${className ? ` ${className}` : ""}`}
      role={type === "error" ? "alert" : "status"}
    >
      {children}
    </div>
  );
}

/*
 * Pourwright — Banner component.
 * Error and warning banners: a status dot paired with plain-language text
 * (never colour alone), full background tint and a 1px border. `tone` picks
 * the dot colour and tint; `role` defaults to "status" for warnings and
 * "alert" for errors, but callers may override it (a keys-don't-fit failure
 * is advisory text with an alert role).
 * No remote assets, no dependencies.
 */

import type { ReactNode } from "react";

export type BannerTone = "warn" | "bad";

export interface BannerProps {
  /** Dot + tint family. */
  tone?: BannerTone;
  /** Live-region role for screen readers. */
  role?: "status" | "alert";
  children: ReactNode;
  className?: string;
}

export default function Banner({
  tone = "warn",
  role,
  children,
  className,
}: BannerProps) {
  return (
    <div
      className={`banner banner--${tone}${className ? ` ${className}` : ""}`}
      role={role ?? (tone === "bad" ? "alert" : "status")}
    >
      <span
        className={`dot dot--${tone === "bad" ? "bad" : "warn"}`}
        aria-hidden="true"
      />
      <span className="banner-text">{children}</span>
    </div>
  );
}
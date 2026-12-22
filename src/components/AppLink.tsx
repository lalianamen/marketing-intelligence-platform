"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

/** Thin moving line at the top of the window while the next page is on its way. */
function Pending() {
  const { pending } = useLinkStatus();
  return pending ? <span aria-hidden data-testid="nav-pending" className="nav-pending" /> : null;
}

/**
 * Link between pages of the app: opens without reloading the whole site and shows at once that the
 * click worked. Not for files, sign-in at other services or /open routes: those need a plain <a>.
 */
export function AppLink({ children, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link {...props}>
      {children}
      <Pending />
    </Link>
  );
}

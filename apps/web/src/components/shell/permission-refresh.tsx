"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { PERMISSION_DENIED_EVENT } from "@/lib/api/client/fetch";

/**
 * A profile can change while a member's page is open. When the server refuses a request, the
 * shell's permissions are read again, so a module switched off leaves the menu. Once per page:
 * something that keeps being refused must not keep reloading.
 */
export function PermissionRefresh() {
  const router = useRouter();
  const pathname = usePathname();
  const refreshed = useRef<string | null>(null);
  useEffect(() => {
    const refresh = () => {
      if (refreshed.current === pathname) return;
      refreshed.current = pathname;
      router.refresh();
    };
    window.addEventListener(PERMISSION_DENIED_EVENT, refresh);
    return () => window.removeEventListener(PERMISSION_DENIED_EVENT, refresh);
  }, [router, pathname]);
  return null;
}

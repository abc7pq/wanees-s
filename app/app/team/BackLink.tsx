"use client";
import { useRouter } from "next/navigation";

/** Back to where the visitor came from (their event's first screen); the landing page when opened directly. */
export function BackLink({ className }: { className?: string }) {
  const router = useRouter();
  return (
    <button type="button" className={className} onClick={() => (window.history.length > 1 ? router.back() : router.push("/"))} aria-label="رجوع">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" d="m9 6 6 6-6 6" /></svg>
      <span>رجوع</span>
    </button>
  );
}

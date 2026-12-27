'use client';

import { ArrowUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";

// Move only the overflowing rail. scrollIntoView can also move the page behind it.
export function useActiveRail<T extends HTMLElement = HTMLElement>(active: string, count: number) {
  const rail = useRef<T>(null);

  useEffect(() => {
    const nav = rail.current;
    if (!nav) return;
    const reveal = () => {
      const selected = nav.querySelector('[aria-current="page"], [aria-pressed="true"]');
      if (!selected) return;
      const item = selected.getBoundingClientRect();
      const box = nav.getBoundingClientRect();
      if (nav.scrollWidth > nav.clientWidth && (item.left < box.left || item.right > box.right)) {
        nav.scrollBy({ left: item.left - box.left + (item.width - box.width) / 2 });
      }
      const sidebar = nav.closest("aside");
      if (sidebar && sidebar.scrollHeight > sidebar.clientHeight) {
        const bounds = sidebar.getBoundingClientRect();
        if (item.top < bounds.top || item.bottom > bounds.bottom) {
          sidebar.scrollBy({ top: item.top - bounds.top + (item.height - bounds.height) / 2 });
        }
      }
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [active, count]);

  return rail;
}

export function BackToTop({ className }: { className: string }) {
  const marker = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!marker.current) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(!entry.isIntersecting), {
      rootMargin: "320px 0px 0px",
    });
    observer.observe(marker.current);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <span ref={marker} aria-hidden="true" className="pointer-events-none absolute left-0 top-0 h-px w-px" />
      {visible && (
        <button
          type="button"
          aria-label="Kembali ke atas"
          title="Kembali ke atas"
          className={`scroll-top-button fixed z-30 flex h-11 w-11 items-center justify-center rounded-full border border-pastel-lavender bg-white text-accent-violet shadow-shell motion-safe:transition-transform active:scale-95 ${className}`}
          onClick={() => {
            window.scrollTo({ top: 0 });
            document.querySelector<HTMLElement>('nav [aria-current="page"]')?.focus({ preventScroll: true });
          }}
        >
          <ArrowUp className="h-5 w-5" strokeWidth={1.75} />
        </button>
      )}
    </>
  );
}

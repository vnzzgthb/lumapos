'use client';

import { useEffect, useState } from "react";
import { animate, useReducedMotion } from "framer-motion";
import { formatIDR } from "@/lib/utils";

interface AnimatedNumberProps {
  value: number;
  currency?: boolean;
  className?: string;
}

export function AnimatedNumber({ value, currency = true, className }: AnimatedNumberProps) {
  const reduced = useReducedMotion();
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    if (reduced || display === value) {
      setDisplay(value);
      return;
    }
    const controls = animate(display, value, {
      duration: 0.36,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplay(Math.round(latest)),
      onComplete: () => setDisplay(value),
    });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, reduced]);

  const amount = reduced ? value : display;

  return (
    <span className={`tabular-nums ${className ?? ""}`}>
      {currency ? formatIDR(amount) : amount.toLocaleString("id-ID")}
    </span>
  );
}

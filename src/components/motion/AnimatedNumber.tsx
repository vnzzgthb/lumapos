'use client';

import { useEffect, useState } from "react";
import { animate } from "framer-motion";
import { formatIDR } from "@/lib/utils";

interface AnimatedNumberProps {
  value: number;
  currency?: boolean;
  className?: string;
}

export function AnimatedNumber({ value, currency = true, className }: AnimatedNumberProps) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const controls = animate(display, value, {
      duration: 0.36,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => setDisplay(Math.round(latest)),
      onComplete: () => setDisplay(value),
    });
    return () => {
      controls.stop();
      setDisplay(value);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <span className={`tabular-nums ${className ?? ""}`}>
      {currency ? formatIDR(display) : display.toLocaleString("id-ID")}
    </span>
  );
}

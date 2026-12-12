"use client";

import { useEffect, useRef, useState } from "react";
import { animate, useReducedMotion } from "motion/react";

/** A number that counts to its new value when it changes, so totals visibly react to a move. */
export function AnimatedNumber({
  value,
  format = (n) => n.toLocaleString("en-US"),
  className,
}: {
  value: number;
  format?: (n: number) => string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(value);
  const current = useRef(value);

  useEffect(() => {
    if (reduce || current.current === value) {
      current.current = value;
      return;
    }
    const controls = animate(current.current, value, {
      duration: 0.5,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: (latest) => {
        current.current = latest;
        setShown(latest);
      },
    });
    return () => controls.stop();
  }, [value, reduce]);

  return <span className={className}>{format(Math.round(reduce ? value : shown))}</span>;
}

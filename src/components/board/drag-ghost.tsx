"use client";

// How a card moves while it is being dragged, and how it comes to rest when it is let go.

import { useEffect, useState } from "react";
import { motion, useMotionValue, useReducedMotion, useSpring, useTransform, useVelocity } from "motion/react";
import { CardFace } from "./donor-card";
import type { BoardCard } from "./pipeline";

/** Where on the card the pointer took hold, from 0 to 1 across and down. */
export type Grab = { x: number; y: number };

export const GRAB_CENTRE: Grab = { x: 0.5, y: 0.5 };

/** Sideways speed, in pixels a second, at which the card leans as far as it will go. */
const FULL_LEAN_SPEED = 1600;
const FULL_LEAN_DEGREES = 12;

/**
 * The copy of a card that follows the pointer. It hangs from the point it was picked up at: it trails behind when
 * pulled sideways, sways to a stop when the hand stops, and straightens as it is let go.
 */
export function DragGhost({ card, topCount, topScore, grab }: { card: BoardCard; topCount: number; topScore: number; grab: Grab }) {
  const reduce = useReducedMotion();
  const [phase, setPhase] = useState<"rest" | "held" | "released">("rest");

  const pointerX = useMotionValue(0);
  const speed = useVelocity(pointerX);
  // Held near the top, the card's weight trails below the pointer. Held near the bottom, it trails above.
  const side = grab.y < 0.6 ? 1 : -1;
  const lean = useTransform(speed, [-FULL_LEAN_SPEED, 0, FULL_LEAN_SPEED], [-FULL_LEAN_DEGREES * side, 0, FULL_LEAN_DEGREES * side], { clamp: true });
  // Loose enough to swing past upright once or twice before it settles.
  const rotate = useSpring(lean, { stiffness: 210, damping: 11, mass: 0.55 });
  const scale = useSpring(1, { stiffness: 380, damping: 20 });

  useEffect(() => {
    const lift = requestAnimationFrame(() => {
      setPhase((now) => (now === "rest" ? "held" : now));
      if (!reduce) scale.set(1.04);
    });
    const follow = (event: PointerEvent) => {
      if (!reduce) pointerX.set(event.clientX);
    };
    const letGo = () => {
      setPhase("released");
      scale.set(1);
      window.removeEventListener("pointermove", follow);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") letGo();
    };
    window.addEventListener("pointermove", follow);
    window.addEventListener("pointerup", letGo);
    window.addEventListener("pointercancel", letGo);
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(lift);
      window.removeEventListener("pointermove", follow);
      window.removeEventListener("pointerup", letGo);
      window.removeEventListener("pointercancel", letGo);
      window.removeEventListener("keydown", onKey);
    };
  }, [pointerX, scale, reduce]);

  return (
    <motion.div className="cursor-grabbing will-change-transform" style={{ rotate, scale, transformOrigin: `${grab.x * 100}% ${grab.y * 100}%` }}>
      <CardFace card={card} topCount={topCount} topScore={topScore} lifted={phase === "held"} still />
    </motion.div>
  );
}

/** A spring's path from 0 to 1, going a little past 1 before it settles, as steps the browser can play. */
const SPRING_PATH = (() => {
  const steps = 36;
  const damping = 0.68;
  const pace = 9;
  const wobble = pace * Math.sqrt(1 - damping * damping);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    if (i === steps) return 1;
    return 1 - Math.exp(-damping * pace * t) * (Math.cos(wobble * t) + ((damping * pace) / wobble) * Math.sin(wobble * t));
  });
})();

/** The part of the flight after which the flying copy fades out and the real card shows through. */
const ARRIVED = 0.55;

/**
 * Flies the dragged copy from where it was let go to the card's real place on the board, with a small bounce, then
 * fades it into the real card. `start` is how far the copy has already been moved. `onArrive` runs as it gets there.
 * With nowhere to fly to (the card is further down a long column than is drawn), the copy sinks into the column.
 */
export function flyTo(copy: HTMLElement, start: { x: number; y: number }, target: Element | null, onArrive: () => void): Promise<void> {
  return new Promise((resolve) => {
    const at = (x: number, y: number) => `translate3d(${x}px, ${y}px, 0)`;
    let frames: Keyframe[];
    let duration: number;
    let arriveAfter: number;

    if (target) {
      const from = copy.getBoundingClientRect();
      const to = target.getBoundingClientRect();
      const dx = to.left - from.left;
      const dy = to.top - from.top;
      duration = Math.min(620, 420 + Math.hypot(dx, dy) * 0.2);
      arriveAfter = duration * ARRIVED;
      frames = SPRING_PATH.map((progress, i) => {
        const t = i / (SPRING_PATH.length - 1);
        return {
          offset: t,
          transform: at(start.x + dx * progress, start.y + dy * progress),
          opacity: t <= ARRIVED ? 1 : 1 - (t - ARRIVED) / (1 - ARRIVED),
        };
      });
    } else {
      duration = 240;
      arriveAfter = 0;
      frames = [
        { transform: `${at(start.x, start.y)} scale(1)`, opacity: 1 },
        { transform: `${at(start.x, start.y + 10)} scale(0.9)`, opacity: 0 },
      ];
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      resolve();
    };
    window.setTimeout(onArrive, arriveAfter);
    // If the browser never reports the end (a hidden tab), carry on anyway.
    window.setTimeout(finish, duration + 250);
    const flight = copy.animate(frames, { duration, easing: target ? "linear" : "ease-out", fill: "forwards" });
    flight.onfinish = finish;
    flight.oncancel = finish;
  });
}

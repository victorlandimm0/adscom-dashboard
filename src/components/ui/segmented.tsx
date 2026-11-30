"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { cx, focusRing } from "./cx";

// Controle segmentado ÚNICO dos gráficos (refinamento da Inteligência, 27/11/2026). Um indicador preto desliza até a
// opção ativa (posição medida, então rótulos de larguras diferentes funcionam; só transform/width, zerados por
// prefers-reduced-motion). fill: divide a largura toda no celular; se os rótulos não couberem, o grupo rola na horizontal.
export function SegmentedControl<T extends string | number>({ label, value, options, onChange, fill = true, size = "md" }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; fill?: boolean; size?: "sm" | "md";
}) {
  const groupRef = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null);
  const index = Math.max(0, options.findIndex(([key]) => key === value));

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const measure = () => {
      const button = group.querySelectorAll<HTMLButtonElement>("button")[index];
      if (button) setThumb({ left: button.offsetLeft, width: button.offsetWidth });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    return () => observer.disconnect();
  }, [index, options.length]);

  return (
    <div className={cx("max-w-full overflow-x-auto [scrollbar-width:none]", fill ? "w-full sm:w-auto" : "w-auto")}>
      <div ref={groupRef} role="group" aria-label={label}
        className={cx("relative flex rounded-full border border-graphite-200 bg-white p-1", fill ? "min-w-full sm:inline-flex sm:min-w-0" : "inline-flex")}>
        {thumb && (
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-1 left-0 rounded-full bg-ink shadow-[0_1px_2px_rgb(3_4_7/0.18)] transition-[transform,width] duration-300 ease-out-soft"
            style={{ width: thumb.width, transform: `translateX(${thumb.left}px)` }} />
        )}
        {options.map(([key, text], position) => (
          <button key={String(key)} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
            className={cx(focusRing, "relative z-[1] flex-1 shrink-0 rounded-full px-3 font-body font-semibold whitespace-nowrap transition-colors duration-200 sm:flex-none sm:px-4",
              size === "sm" ? "min-h-8 text-xs" : "min-h-10 text-xs sm:text-aux",
              value === key ? (thumb ? "text-paper" : "bg-ink text-paper") : "text-graphite-600 hover:text-ink",
              position === index && !thumb && "bg-ink")}>{text}</button>
        ))}
      </div>
    </div>
  );
}

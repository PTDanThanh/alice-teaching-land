"use client";

import { useEffect, useRef } from "react";

export default function QuizletTest({ src, title, center }: { src: string; title: string; center: boolean }) {
  const container = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = container.current;
    if (!frame) return;

    // Give Quizlet's setup dialog extra room without shrinking touch targets too far.
    const fit = () => {
      const scale = Math.min(1, Math.max(0.8, frame.clientHeight / 900));
      frame.style.setProperty("--scale", String(scale));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    if (center) frame.scrollIntoView({ block: "center", behavior: "instant" });
    return () => observer.disconnect();
  }, [center]);

  return (
    <div ref={container} className="h-[min(90dvh,1000px)] overflow-hidden rounded-xl bg-[#F6F3FF]">
      <iframe
        src={src}
        title={title}
        allowFullScreen
        className="block origin-top-left border-0"
        style={{
          width: "calc(100% / var(--scale, 1))",
          height: "calc(100% / var(--scale, 1))",
          transform: "scale(var(--scale, 1))",
        }}
      />
    </div>
  );
}

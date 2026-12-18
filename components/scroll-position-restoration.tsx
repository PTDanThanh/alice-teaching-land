"use client";

import { useEffect } from "react";

const storagePrefix = "alice:scroll-position:v1:";

type ScrollPosition = {
  x: number;
  y: number;
};

function isScrollPosition(value: unknown): value is ScrollPosition {
  return (
    typeof value === "object" &&
    value !== null &&
    "x" in value &&
    "y" in value &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    value.x >= 0 &&
    value.y >= 0
  );
}

export default function ScrollPositionRestoration() {
  useEffect(() => {
    const key = `${storagePrefix}${window.location.href}`;
    const navigation = performance
      .getEntriesByType("navigation")
      .find((entry): entry is PerformanceNavigationTiming => entry.entryType === "navigation");
    let savedPosition: ScrollPosition | null = null;

    try {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (isScrollPosition(parsed)) {
          savedPosition = parsed;
        } else {
          sessionStorage.removeItem(key);
        }
      }
    } catch (error) {
      console.error("[Scroll restoration] Could not read the saved position.", error);
    }

    let pending = navigation?.type === "reload" && savedPosition !== null;
    let observer: ResizeObserver | null = null;
    let frame = 0;
    let timeout = 0;

    function finishRestoration(removeSavedPosition: boolean) {
      pending = false;
      observer?.disconnect();
      observer = null;
      if (frame) cancelAnimationFrame(frame);
      if (timeout) window.clearTimeout(timeout);
      if (removeSavedPosition) {
        try {
          sessionStorage.removeItem(key);
        } catch (error) {
          console.error("[Scroll restoration] Could not clear the saved position.", error);
        }
      }
    }

    function restoreWhenReady() {
      if (!pending || !savedPosition || frame) return;

      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pending || !savedPosition) return;

        const maxScrollY =
          document.documentElement.scrollHeight - window.innerHeight;
        if (maxScrollY < savedPosition.y) return;

        window.scrollTo(savedPosition.x, savedPosition.y);
        finishRestoration(true);
      });
    }

    function savePosition() {
      if (pending) return;
      try {
        sessionStorage.setItem(
          key,
          JSON.stringify({ x: window.scrollX, y: window.scrollY }),
        );
      } catch (error) {
        console.error("[Scroll restoration] Could not save the position.", error);
      }
    }

    if (pending) {
      observer = new ResizeObserver(restoreWhenReady);
      observer.observe(document.documentElement);
      if (document.body) observer.observe(document.body);
      timeout = window.setTimeout(() => {
        if (!pending || !savedPosition) return;
        window.scrollTo(savedPosition.x, savedPosition.y);
        finishRestoration(true);
      }, 5000);
      restoreWhenReady();
    }

    window.addEventListener("pagehide", savePosition);
    return () => {
      window.removeEventListener("pagehide", savePosition);
      finishRestoration(false);
    };
  }, []);

  return null;
}

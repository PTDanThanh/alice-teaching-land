"use client";

import { useEffect, useRef, type RefObject } from "react";

export function useClickOutside<T extends HTMLElement>(
    ref: RefObject<T | null>,
    onClickOutside: () => void,
) {
    const callbackRef = useRef(onClickOutside);

    useEffect(() => {
        callbackRef.current = onClickOutside;
    }, [onClickOutside]);

    useEffect(() => {
        function handleOutsideInteraction(event: Event) {
            const element = ref.current;

            if (element && !element.contains(event.target as Node)) {
                callbackRef.current();
            }
        }

        document.addEventListener("pointerdown", handleOutsideInteraction);
        document.addEventListener("focusin", handleOutsideInteraction);

        return () => {
            document.removeEventListener("pointerdown", handleOutsideInteraction);
            document.removeEventListener("focusin", handleOutsideInteraction);
        };
    }, [ref]);
}

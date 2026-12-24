/** Ghép class: bỏ giá trị falsy. `className` truyền vào luôn đặt cuối. */
export type ClassValue = string | number | bigint | boolean | null | undefined | ClassValue[];

export function cn(...inputs: ClassValue[]): string {
  const out: string[] = [];
  const walk = (v: ClassValue) => {
    if (v === true || v === false || v === null || v === undefined || v === "" || v === 0) return;
    if (Array.isArray(v)) v.forEach(walk);
    else out.push(String(v));
  };
  inputs.forEach(walk);
  return out.join(" ");
}

/** Focus ring chuẩn cho mọi phần tử tương tác. */
export const focusRing =
  "outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background";

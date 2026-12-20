// Tỉ lệ chiều dài đường đi. Thỏ dừng cạnh bệ để không che nút.
export const roads = [
  { mode: "wide", width: 1200, height: 400, size: 84,
    d: "M50 320 H360 C600 320 600 140 840 140 H1120",
    stops: [0.028, 0.201, 0.65] },
  { mode: "tall", width: 360, height: 600, size: 52,
    d: "M50 85 C50 180 252 105 252 210 C252 330 108 270 108 390 C108 510 295 425 295 550",
    stops: [0, 0.185, 0.487] },
] as const;

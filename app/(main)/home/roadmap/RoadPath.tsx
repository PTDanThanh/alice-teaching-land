import { roads } from "./roadPaths";
import s from "./Roadmap.module.css";

export default function RoadPath() {
  return roads.map(({mode, width, height, d}) => (
    <svg key={mode} className={s[mode]} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      <g fill="none" strokeLinecap="round">
        <path d={d} stroke="#8858db" strokeWidth="36" transform="translate(0 5)" />
        <path d={d} stroke="#b59afa" strokeWidth="36" />
        <path d={d} stroke="white" strokeWidth="4" strokeDasharray="14 14" />
      </g>
    </svg>
  ));
}

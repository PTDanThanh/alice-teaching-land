import { LuLoaderCircle } from "davi-icons/lu";
import { cn } from "./cn";

export interface SpinnerProps {
  size?: 16 | 20 | 24;
  className?: string;
  label?: string;
}

export function Spinner({ size = 16, className, label = "Đang tải" }: SpinnerProps) {
  return (
    <span role="status" aria-label={label} className={cn("inline-flex", className)}>
      <LuLoaderCircle size={size} className="animate-spin" aria-hidden />
    </span>
  );
}

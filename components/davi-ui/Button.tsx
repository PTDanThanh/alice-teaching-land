import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn, focusRing } from "./cn";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  iconLeft?: ReactNode;
  iconRight?: ReactNode;
  /** Nút chỉ có icon: bắt buộc truyền `aria-label`. */
  iconOnly?: boolean;
  fullWidth?: boolean;
}

const variants: Record<ButtonVariant, string> = {
  primary: "bg-violet-600 text-white hover:bg-violet-700 active:bg-violet-800",
  secondary: "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50",
  ghost: "text-slate-700 hover:bg-slate-50",
  danger: "bg-red-600 text-white hover:bg-red-700 active:bg-red-800",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-8 px-3 gap-1.5 text-sm",
  md: "h-9 px-4 gap-2 text-sm",
  lg: "h-10 px-4 gap-2 text-sm",
};

const iconOnlySizes: Record<ButtonSize, string> = { sm: "h-8 w-8", md: "h-9 w-9", lg: "h-10 w-10" };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", loading = false, iconLeft, iconRight, iconOnly, fullWidth, disabled, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-xl font-semibold whitespace-nowrap transition-colors select-none",
        "disabled:pointer-events-none disabled:opacity-50",
        focusRing,
        variants[variant],
        iconOnly ? iconOnlySizes[size] : sizes[size],
        fullWidth && "w-full",
        className,
      )}
      {...rest}
    >
      {loading ? <Spinner size={size === "lg" ? 20 : 16} /> : iconLeft}
      {iconOnly ? (loading ? null : children) : children}
      {!loading && iconRight}
    </button>
  );
});

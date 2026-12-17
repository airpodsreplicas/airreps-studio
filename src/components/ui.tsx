import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type ComponentType,
  type ReactNode,
} from "react";
import { Check, ChevronDown, LoaderCircle, X } from "lucide-react";
import { cx } from "../util";

export type IconType = ComponentType<{
  size?: number;
  className?: string;
  strokeWidth?: number;
}>;

export function Spinner({
  size = 16,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <LoaderCircle size={size} className={cx("spin", className)} aria-hidden />
  );
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger" | "teal";

export function Button({
  variant = "secondary",
  size,
  icon: Icon,
  loading,
  children,
  className,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant;
  size?: "sm" | "lg";
  icon?: IconType;
  loading?: boolean;
}) {
  const iconSize = size === "sm" ? 14 : size === "lg" ? 18 : 16;
  return (
    <button
      type="button"
      className={cx("btn", `btn-${variant}`, size && `btn-${size}`, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? (
        <Spinner size={iconSize} />
      ) : Icon ? (
        <Icon size={iconSize} />
      ) : null}
      {children}
    </button>
  );
}

export function Card({
  title,
  icon: Icon,
  eyebrow,
  actions,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  icon?: IconType;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cx("card rise", className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-5 pt-5 pb-1 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            {Icon && (
              <span className="grid size-9 flex-none place-items-center rounded-xl border border-line bg-well text-ink-2">
                <Icon size={17} />
              </span>
            )}
            <div className="min-w-0">
              {eyebrow && <div className="eyebrow mb-1.5">{eyebrow}</div>}
              {title && (
                <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-ink max-sm:leading-snug max-sm:text-balance sm:truncate">
                  {title}
                </h2>
              )}
            </div>
          </div>
          {actions && (
            <div className="flex flex-none items-center gap-2">{actions}</div>
          )}
        </header>
      )}
      <div className={cx("px-5 pt-4 pb-5 sm:px-6 sm:pb-6", bodyClassName)}>
        {children}
      </div>
    </section>
  );
}

export function Switch({
  checked,
  onChange,
  pending,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  pending?: boolean;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-busy={pending || undefined}
      disabled={disabled || pending}
      className="switch"
      style={pending ? { opacity: 0.85, cursor: "progress" } : undefined}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb">{pending && <Spinner size={12} />}</span>
    </button>
  );
}

export function ToggleRow({
  icon: Icon,
  title,
  desc,
  checked,
  onChange,
  pending,
  disabled,
  badge,
}: {
  icon?: IconType;
  title: string;
  desc?: ReactNode;
  checked: boolean;
  onChange: (next: boolean) => void;
  pending?: boolean;
  disabled?: boolean;
  badge?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3.5 py-3">
      {Icon && (
        <span
          className={cx(
            "grid size-8 flex-none place-items-center rounded-[10px] transition-colors",
            checked ? "bg-coral/12 text-coral" : "bg-white/[0.04] text-ink-3",
          )}
        >
          <Icon size={16} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-ink">
          {title}
          {badge}
        </div>
        {desc && (
          <div className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
            {desc}
          </div>
        )}
      </div>
      <Switch
        checked={checked}
        onChange={onChange}
        pending={pending}
        disabled={disabled}
        label={title}
      />
    </div>
  );
}

export interface SegOption<T extends string | number> {
  value: T;
  label: string;
  icon?: IconType;
  hint?: string;
}

export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  pending,
  disabled,
  tall,
  label,
  className,
}: {
  options: SegOption<T>[];
  value: T;
  onChange: (v: T) => void;
  pending?: boolean;
  disabled?: boolean;
  tall?: boolean;
  label: string;
  className?: string;
}) {
  const idx = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const n = options.length;
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-busy={pending || undefined}
      className={cx("seg", tall && "seg-tall", className)}
      style={pending ? { cursor: "progress" } : undefined}
    >
      <span
        className="seg-indicator"
        style={{
          left: `calc(3px + ${idx} * ((100% - 6px) / ${n}))`,
          width: `calc((100% - 6px) / ${n})`,
        }}
        aria-hidden
      />
      {options.map((o) => {
        const selected = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={selected}
            title={o.hint}
            className="seg-btn"
            disabled={disabled || pending}
            onClick={() => !selected && onChange(o.value)}
          >
            {Icon &&
              (pending && selected ? (
                <Spinner size={tall ? 18 : 14} />
              ) : (
                <Icon
                  size={tall ? 18 : 14}
                  className={selected ? "text-coral" : undefined}
                />
              ))}
            <span className="truncate">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function RangeSlider({
  value,
  min,
  max,
  step = 1,
  onChange,
  onCommit,
  disabled,
  label,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  disabled?: boolean;
  label: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <input
      type="range"
      className="range"
      aria-label={label}
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      style={{ ["--pct" as string]: `${pct}%` }}
      onChange={(e) => onChange(Number(e.target.value))}
      onPointerUp={(e) =>
        onCommit?.(Number((e.target as HTMLInputElement).value))
      }
      onKeyUp={(e) => onCommit?.(Number((e.target as HTMLInputElement).value))}
    />
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  width = 560,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    panelRef.current
      ?.querySelector<HTMLElement>("textarea, input, button")
      ?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center p-4"
      role="presentation"
    >
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="card rise relative w-full max-h-[90dvh] overflow-auto scroll-thin"
        style={{ maxWidth: width }}
      >
        <div className="flex items-center justify-between gap-3 px-6 pt-5">
          <h2
            id={titleId}
            className="text-[16px] font-semibold tracking-[-0.01em]"
          >
            {title}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="px-6 pt-4 pb-6">{children}</div>
        {footer && (
          <div className="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

export function Drawer({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <div
      className={cx(
        "fixed inset-0 z-50 transition-[visibility]",
        !open && "invisible",
      )}
      aria-hidden={!open}
      inert={!open}
    >
      <div
        className={cx(
          "absolute inset-0 bg-black/55 backdrop-blur-[2px] transition-opacity duration-300",
          open ? "opacity-100" : "opacity-0",
        )}
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : "Panel"}
        className={cx(
          "absolute top-0 right-0 flex h-full w-full max-w-[520px] flex-col border-l border-line bg-[#181818] shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.3,0.7,0.4,1)]",
          open ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-6 py-4">
          <h2 className="text-[16px] font-semibold tracking-[-0.01em]">
            {title}
          </h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="scroll-thin flex-1 overflow-y-auto px-6 py-5">
          {children}
        </div>
      </aside>
    </div>
  );
}

export function CheckItem({
  ok,
  waiting,
  title,
  detail,
}: {
  ok: boolean;
  /** Not evaluated yet (e.g. no package chosen) — neutral instead of failed. */
  waiting?: boolean;
  title: string;
  detail?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span
        className={cx(
          "mt-px grid size-5 flex-none place-items-center rounded-full",
          ok
            ? "bg-ok/15 text-ok"
            : waiting
              ? "border border-line-strong text-ink-3"
              : "bg-bad/15 text-bad",
        )}
      >
        {ok ? (
          <Check size={12} strokeWidth={3} />
        ) : waiting ? (
          <span className="size-1.5 rounded-full bg-ink-3/70" />
        ) : (
          <X size={12} strokeWidth={3} />
        )}
      </span>
      <div className="min-w-0">
        <div
          className={cx(
            "text-[13.5px] font-medium",
            ok ? "text-ink" : "text-ink-2",
          )}
        >
          {title}
        </div>
        {detail && (
          <div className="mt-0.5 text-[12.5px] text-ink-3">{detail}</div>
        )}
      </div>
    </li>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
}: {
  icon: IconType;
  title: string;
  body: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="card rise flex flex-col items-center px-6 py-14 text-center">
      <span className="mb-4 grid size-12 place-items-center rounded-2xl border border-line bg-well text-ink-3">
        <Icon size={22} />
      </span>
      <h3 className="text-[16px] font-semibold">{title}</h3>
      <p className="mt-1.5 max-w-md text-[13.5px] leading-relaxed text-ink-3">
        {body}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
}

/** Native select (fully accessible) dressed to match the dark UI. */
export function Select<T extends string | number>({
  value,
  options,
  onChange,
  pending,
  disabled,
  label,
  className,
  id,
}: {
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (v: T) => void;
  pending?: boolean;
  disabled?: boolean;
  label: string;
  className?: string;
  id?: string;
}) {
  const known = options.some((o) => o.value === value);
  return (
    <div className={cx("relative min-w-0", className)}>
      <select
        id={id}
        aria-label={label}
        aria-busy={pending || undefined}
        className="input select pr-9"
        value={String(value)}
        disabled={disabled || pending}
        onChange={(e) => {
          const raw = e.target.value;
          const match = options.find((o) => String(o.value) === raw);
          if (match) onChange(match.value);
        }}
      >
        {!known && (
          <option value={String(value)}>Custom ({String(value)})</option>
        )}
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
      <span className="pointer-events-none absolute inset-y-0 right-3 grid place-items-center text-ink-3">
        {pending ? <Spinner size={14} /> : <ChevronDown size={15} />}
      </span>
    </div>
  );
}

export function ProgressBar({
  percent,
  tone = "brand",
  animated,
  className,
}: {
  percent: number;
  tone?: "brand" | "ok" | "warn" | "bad";
  animated?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "h-2.5 overflow-hidden rounded-full bg-white/[0.07]",
        className,
      )}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
    >
      <div
        className="relative h-full overflow-hidden rounded-full transition-[width] duration-700 ease-out"
        style={{
          width: `${Math.max(0, Math.min(100, percent))}%`,
          backgroundColor:
            tone === "bad"
              ? "#f2555a"
              : tone === "ok"
                ? "#5fcf8f"
                : tone === "warn"
                  ? "#f0b44c"
                  : undefined,
          backgroundImage:
            tone === "brand" ? "var(--brand-gradient)" : undefined,
        }}
      >
        {animated && (
          <span aria-hidden className="progress-stripes absolute inset-0" />
        )}
      </div>
    </div>
  );
}

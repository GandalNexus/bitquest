"use client";

import { Loader2 } from "lucide-react";
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Standard button for CRUD actions: shows a spinner and a label
 * dynamique quand `pending=true`, et devient non-cliquable automatiquement.
 *
 * Minimal wrapper over a plain <button> (no dependency on the shadcn Button
 * component) because the admin CRUD forms already use inline tailwind
 * styles, so no visual breakage.
 */
interface PendingButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  pending: boolean;
  /** Label shown when `pending` is `false`. */
  children: ReactNode;
  /** Label shown when `pending` is `true`. Default: "Enregistrement…". */
  pendingLabel?: ReactNode;
}

export const PendingButton = forwardRef<HTMLButtonElement, PendingButtonProps>(
  function PendingButton(
    { pending, children, pendingLabel, className, disabled, ...rest },
    ref,
  ) {
    return (
      <button
        ref={ref}
        {...rest}
        disabled={disabled || pending}
        aria-busy={pending || undefined}
        className={cn(
          "inline-flex items-center justify-center gap-1.5 disabled:cursor-not-allowed disabled:opacity-60",
          className,
        )}
      >
        {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
        {pending ? (pendingLabel ?? "Enregistrement…") : children}
      </button>
    );
  },
);

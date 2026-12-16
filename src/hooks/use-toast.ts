import type * as React from "react";
import { toast as sonner } from "sonner";

/**
 * Compatibility layer: the app mounts only the sonner <Toaster /> (App.tsx), so the old shadcn
 * `useToast().toast({ title, description, variant })` calls are forwarded to sonner. Without this,
 * every confirmation and error raised through this hook was silently dropped.
 */
type ToastInput = {
  title?: React.ReactNode;
  description?: React.ReactNode;
  variant?: "default" | "destructive" | null;
  duration?: number;
  /** Optional action element (e.g. a "Tentar de novo" button) shown beside the message. */
  action?: React.ReactNode;
};

function show({ title, description, variant, duration, action }: ToastInput, id?: string | number) {
  const message = title ?? description ?? "";
  const options = { id, duration, action, description: title ? description : undefined };
  return variant === "destructive" ? sonner.error(message, options) : sonner(message, options);
}

function toast(input: ToastInput) {
  const id = show(input);
  return {
    id: String(id),
    dismiss: () => { sonner.dismiss(id); },
    update: (next: ToastInput) => { show({ ...input, ...next }, id); },
  };
}

function useToast() {
  return { toast, dismiss: (toastId?: string) => { sonner.dismiss(toastId); } };
}

export { useToast, toast };

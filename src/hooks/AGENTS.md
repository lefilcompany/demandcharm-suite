# src/hooks — project rules

- `use-toast.ts` forwards `useToast().toast({ title, description, variant, action })` to sonner, because App.tsx mounts only the sonner `<Toaster />` — the shadcn toaster was never mounted, so every confirmation and error raised through this hook (most finance screens) was silently dropped. New code may call `toast` from `sonner` directly; never mount a second toaster.

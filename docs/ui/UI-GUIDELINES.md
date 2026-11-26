# UniHR Scoped UI Guidelines (Batch 3A.3)

Derived from `src/app/globals.css` OKLCH tokens, `antislop.md` (`C-1`–`C-5`, `R-02`, `R-03`, `R-25`, `R-27`, `R-32`), and `.agents/skills/modern-web-guidance`. Applies strictly to Batch 3A.3 tables, forms, modals, toasts, and empty states. Zero redesigns or decorative animations.

## Tokens & Typography
- Reuse existing CSS variables from `src/app/globals.css`: `--background`, `--foreground`, `--card`, `--border`, `--primary`, `--destructive`, `--muted-foreground`, `--ring`, `--radius` (`0.625rem`).
- Brand action styling: solid `bg-teal-700 hover:bg-teal-800 text-white` for primary submit actions, `bg-emerald-600 hover:bg-emerald-700 text-white` for finalization, and semantic `variant="outline"` / `variant="destructive"` for secondary and destructive actions.
- Enforce `tabular-nums` (`tabular-nums`) on currency, date, and count cells; maintain WCAG AA >= 4.5:1 contrast.
- No decorative transitions/animations and no unrequested em dashes (`—`) in new copy.

## Tables
- Wrap data tables in `overflow-x-auto max-h-[70vh] overflow-y-auto` inside `<Card><CardContent className="p-0">`.
- Use sticky `<thead>` headers (`sticky top-0 bg-muted/80 backdrop-blur`) with semantic `<th scope="col">` headers; align text left and numbers right.
- Omit unauthorized columns (such as Salary for HR) both server-side and in `<thead>`/`<tbody>`; adjust empty-state `colSpan` to match rendered columns.

## Forms & Controls
- Every form control must pair an explicit visible `<Label htmlFor="...">` with matching `id` and `name`.
- Set `type="button"` on non-submit triggers (e.g., Cancel, toggle chips) and `type="submit"` inside `<form onSubmit={...}>` for Enter-key submit.
- Bind `aria-invalid={Boolean(error)}` and link error text via `aria-describedby` only while an error is shown.
- Render actionable controls ONLY when server permissions permit; never pass sensitive fields (such as `baseSalary` or credentials) to unauthorized clients.

## Modals (`Dialog`)
- Use `@/components/ui/dialog` (Radix Dialog) for blocking confirmations and edit forms, preserving focus trap, `Esc` dismissal, backdrop click behavior, and focus return.
- Provide `DialogTitle` (accessible name) and concise `DialogDescription` when context is needed; place `autoFocus` on the first interactive field.
- Sensitive confirmations (e.g., Mark Paid step-up): clear password state on modal close, cancellation, and successful submit; never log or persist secrets; keep session email read-only.
- Render server/validation errors inline above action buttons using `role="alert"` and `aria-live="polite"`; disable submit buttons while pending (`Loader2` spinner) and ensure >= 44px effective hit targets on mobile.

## Toasts & Empty States
- Keep toasts concise (`useToast` / `toast()`) for async outcomes alongside inline modal errors when the dialog remains open.
- Render clear empty states inside tables and lists (icon + plain message, never blank areas) when data arrays are empty or filtered to none for non-admins.

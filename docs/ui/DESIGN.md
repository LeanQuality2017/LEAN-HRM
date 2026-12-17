# UniHR Design Direction

> Phase 7 reference. For current shell styling and navigation, follow [LEAN CUBE workspace decisions](DESIGN-SYSTEM.md).

This document is the locked direction for all Phase 7 UI work on UniHR. It implements the owner-approved **Operations Ledger** voice and is governed by `docs/ui/UI-GUIDELINES.md` (authoritative) and `antislop.md` (filter only). Every UI pull request in this phase must cite a section from `UI-GUIDELINES.md` and this file, and run the Delivery Gate before declaring done.

## 1. Design Read

A dense, tabular, calm register surface for daily HR staff, managers, employees, and students on desktop and mobile, using a neutral grey brand palette with green reserved exclusively for semantic success. Dials: **ENERGY 1 / RHYTHM 2 / MOTION 1**.

## 2. Identity & motif

UniHR feels like a well-kept Indian HR office register that you can still make sense of five minutes and five years later. Accurate, calm, ordered. Tables and numbers are the heroes; nothing competes with them.

Concretely:

- Every data screen shows the **company** in the page header (LQS / LKE / YBW) and the **tenant scope boundary** for the viewer, so an HR never confuses whose row they are reading.
- Every dollar, rupee, hour, day, and count cell uses `tabular-nums` so columns align like a register's column rules.
- Every table is a ruled table: a sticky header on a muted band, hairline row separators (`border-border`), and a generous whitespace gutter between rows (`px-3 py-2` minimum).
- Every screen shows its **date context** (today, current month, payroll cycle, academic term) so a printed screenshot is still legible a week later.
- The Stark Industries anti-pattern test: if the UniHR wordmark were swapped, it must still feel like ours. We earn this by removing decoration, not by adding a logo.

## 3. Palette

Reuse the neutral grey OKLCH brand tokens defined in `src/app/globals.css` (mapped from the 10 approved neutral hex values). **Green is reserved exclusively for semantic success** (`--success`), separate from the neutral grey brand palette.

**Approved neutral scale (10 values):**
- Bright Snow `#F8F9FA` (`--background`, `--sidebar-foreground`)
- Platinum `#E9ECEF` (`--secondary`, `--muted`, `--accent`)
- Alabaster Grey `#DEE2E6` (`--border`)
- Pale Slate `#CED4DA` (`--input`, `--chart-5`)
- Pale Slate 2 `#ADB5BD` (`--chart-4`, `--sidebar-ring`)
- Slate Grey `#6C757D` (`--chart-3`)
- Iron Grey `#495057` (`--muted-foreground`, `--ring`, `--chart-2`)
- Gunmetal `#343A40` (`--sidebar-accent`, `--sidebar-border`)
- Carbon Black `#212529` (`--foreground`, `--primary`, `--sidebar`, `--chart-1`)
- White `#FFFFFF` (`--card`, `--popover`, `--primary-foreground`)

**Action and status colors (`UI-GUIDELINES §2`):**

- **Primary action** — default `Button` (`bg-primary text-primary-foreground hover:bg-primary/90`, Carbon Black `#212529` with White `#FFFFFF` text). Also matches `themeColor: "#212529"` in `src/app/layout.tsx`.
- **Success** — semantic green (`--success`: `oklch(0.4318 0.0865 166.9128)` / `#065F46` light with `--success-foreground`: `oklch(0.985 0 0)` / `#FFFFFF`, and `--success`: `oklch(0.696 0.17 162.48)` / `#00BC7D` dark with `--success-foreground`: `oklch(0.262 0.0095 248.190)` / `#212529`) paired with a check icon (`StatusBadge`) and semantic success text/emails (`#065F46` on `#E6EFEC` for approved badges).
- **Outline = secondary**, and semantic **green** (`--success`), **red** (`--destructive`), **amber** (`--warning`), and **blue** (`--info`) are the semantic status colours (`success` for approved/paid/completed, `destructive` for delete/void/terminate, `warning` for pending/late, `info` for informational states).

**Palette rules:**
- `--chart-1` through `--chart-5` are data-visualisation **only** (charts and graphs). They must never be used for buttons, badges, cards, backgrounds, or regular body text.
- `--sidebar*` tokens are layout surface colors, not an extra palette lane. They are reused as-is from `globals.css` for the navigation surface and do not contribute new hues.
- Keep brand surfaces and primary actions neutral grey; reserve green strictly for semantic success, with no marketing palettes or unapproved accents.

Forbidden moves: using green for brand chrome or non-success actions, adding raw hex values in components, or hard-coding `#RRGGBB` outside email/PDF/manifest metadata.

## 4. Typography

**Existing font:** `Geist` (sans) and `Geist Mono` (mono), wired by `src/app/layout.tsx` via `next/font/google` and exposed as `--font-geist-sans` / `--font-geist-mono`. The CSS variables are already consumed by `globals.css` (`--font-sans`, `--font-mono`).

**Reason — one line:** Geist's tall x-height and geometric forms keep long attendance and payroll tables legible at `text-sm` on both dense desktop grids and mid-size mobile screens.

**Typography rules:**
- Geist (sans) with `tabular-nums` is **mandatory** for money, dates, counts, and table numbers. Every monetary cell, date cell, counter, percentage, and numeric header inherits `tabular-nums` through the sans family.
- Geist Mono is **only** for codes and IDs (employee code, payslip ID, enrollment ID, leave request ID). It is never used for amounts, dates, counts, or in-table numeric columns.

**Tabular numerals are mandatory** on every money cell, date cell, count, percentage, and `id` shown in a table (`<td className="tabular-nums">`). Money in headers and totals also uses `tabular-nums`. Restrained date format: `dd MMM yyyy` (e.g. `02 Dec 2026`) is the default for human-facing dates; ISO `yyyy-mm-dd` stays inside form inputs.

## 5. Layout & components

Follow `UI-GUIDELINES §3–§6` verbatim. Quick reminders specific to `Operations Ledger`:

- **Sticky thead, no exceptions.** `<thead className="sticky top-0 bg-muted/80 backdrop-blur z-10">` with `<th scope="col">`.
- **`Card p-0` for every data table.** Wrap data tables in `<Card><CardContent className="p-0">` inside `overflow-x-auto max-h-[70vh] overflow-y-auto`.
- **Radix `Dialog` for every modal.** No custom modal markup. Visible `<DialogTitle>`, `Esc` dismiss, focus return to the trigger, `autoFocus` on the first input.
- **44×44px minimum touch targets** on mobile (`min-h-11 min-w-11`). Icon-only buttons get an `aria-label` and meet the target via padding, not by enlarging the icon.
- **Explicit labels everywhere.** `<Label htmlFor="...">` paired with `id`, `name`, `aria-invalid`, `aria-describedby`.
- **One radius / shadow rule:** components use the single `--radius` token (`rounded-lg`, `0.625rem`). No `shadow-lg` on cards — use `border border-border bg-card` instead. Hierarchy comes from a single hairline border plus spacing, never from stacked shadows.
- **Skipping columns** (e.g. forbidden salary for HR/Staff) is enforced both server-side and in the rendered `<thead>`/`<tbody>`. Dynamic `colSpan` in the empty-state row matches the rendered column count.
- **Pagination metadata:** every table ends with `Showing X to Y of Z records` even when the whole result fits on one page.

## 6. Banned AI-slop (absolute)

The following are **not allowed** anywhere in `src/`. Any PR that contains them fails the Delivery Gate. Cite this list in the PR body.

- Purple/blue gradient backgrounds or buttons.
- Glassmorphism (`backdrop-blur-*` on cards for effect), neumorphism, glow, drop-shadow rings.
- Blob illustrations, 3D renders, abstract decorative SVG art, sparkle / magic / wand icons.
- Fake stat-card grids that repeat the same metric in four identical cards.
- "Pill-everything": rounded-full status chips and rounded-full nav items.
- Dark mode by default. Dark mode respects the system preference only; we never force it for branding.
- Buzzword copy in user-visible UI strings: "AI Powered", "Supercharged", "Magic", "Smart", "Next-gen".
- Fake numbers (`99+`, `10k+`, charts with invented data) on landing or in-product surfaces.
- Em dashes (`—`) in user-visible UI copy. Reserved for punctuation in `docs/` only.
- Decorative arrows or chevrons attached to every primary button.

## 7. Per-screen rules

- **Empty, loading, error states are mandatory** on every data screen (table, list, dashboard tile, settings form). Each screen must show:
  - An actionable empty state with a heading, one-line explanation, and a creation CTA when the user has the role and scope.
  - A skeleton or `Loader2` that does not block the surrounding layout, paired with `aria-busy="true"`.
  - An error state as a role="alert" region with a copy that tells the user what failed and what to do next.
- **One-line reason per design decision** in every UI PR (antislop R-31). Every visible change must include a single bullet of the form: `Reason: <one-line, citing UI-GUIDELINES §X or Design.md §Y>`.
- **No dead buttons.** Every button must have a real `onClick`, `href`, or `type="submit"` wired to live functionality, and the destination must exist (route registered in `src/app/(app)/.../page.tsx`). No placeholder CTAs.
- **No nav links to pages that do not exist.** The navigation source-of-truth matches the App Router file tree under `src/app/`. Group/ungroup items in the sidebar only when the underlying route exists and is RBAC-wired.
- **RBAC visibility is part of design.** Columns, actions, and cards that the current role cannot use must be omitted from view, not just disabled. This is also a `UI-GUIDELINES §3` rule; we list it here so it cannot be forgotten.
- **Copy restraint.** Short, factual, present-tense labels. The word "register" is fine and on-brand; the word "AI Powered" is forbidden.

## 8. Delivery gate

Before any UI PR is called done, two gates run, both as PASS/FAIL reports with one line per item:

1. **antislop Delivery Gate** — run from `antislop.md`. Every PASS must cite concrete evidence (file:line or behavior). A report containing any FAIL must not ship.
2. **`npm run preflight`** — must report `ALL GATES PASSED` covering `next typegen`, `tsc --noEmit`, `eslint .`, unit tests, and integration tests when `TEST_DATABASE_URL` is set.

A UI PR is "done" only when both gates print PASS for every item, listed in the PR description.

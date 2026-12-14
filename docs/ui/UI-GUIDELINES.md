# UniHR Primary UI Standards & Component Guidelines

**Document Purpose:** This is the primary and authoritative user interface standard for UniHR across all modules, forms, tables, dialogs, and components.  
**Authority:** This document supersedes all optional design skills and references. All UI implementations must strictly comply with these standards.

---

## 1. UI Standard Hierarchy & Optional Supporting Resources

### Primary Authority
- **`docs/ui/UI-GUIDELINES.md` (This document)**: Authoritative UI standard for UniHR design tokens, component standards, accessibility, responsiveness, and interaction rules.

### Optional Supporting Resources & Boundaries
The repository includes three optional supporting resources that provide design ideas and best practices:
1. **`./antislop.md`**: Optional UI-quality guidance preventing generic AI-generated interface bloat.
   - *Boundary:* Any antislop automated installer, script, or automatic file modification requires explicit owner approval. Never run automated install scripts.
2. **`my-ai-skills/motionsites-web-builder/`**: Optional UI inspiration for cinematic layouts and landing pages before production.
   - *Boundary:* Inspiration only. Decorative animations, heavy 3D canvases, or unapproved styling patterns must not be added to enterprise administrative screens.
3. **`.agents/skills/modern-web-guidance/`**: Optional skill reference for modern HTML/CSS/DOM APIs and accessibility patterns.
   - *Boundary:* Reference for web platform capabilities. Cannot override UniHR UI standards, architecture, or security requirements.

> [!IMPORTANT]
> **Non-Negotiable Rule:** Optional skills and external references **cannot override** UniHR UI standards, owner-approved decisions, architecture, or security requirements. Network installations, package installations, and external commands with significant effects require explicit owner approval.

---

## 2. Visual Consistency & Design Tokens

### Token Architecture (HEX Source of Truth -> Derived OKLCH)
UniHR uses semantic CSS variables in `src/app/globals.css`, wired through `@theme inline` to Tailwind v4 `--color-*` utilities. **HEX values are the source of truth**; OKLCH values are derived from them. If either HEX or OKLCH is updated, the round-trip conversion **must be re-verified**.

| Role | CSS Token | Source HEX | Derived OKLCH Value |
| :--- | :--- | :--- | :--- |
| **Primary Brand (Maroon — CTA/heading/ring)** | `--primary` | `#571C2B` | `oklch(0.3231 0.0881 7.898)` |
| **Primary Foreground (White on Maroon)** | `--primary-foreground` | `#FFFFFF` | `oklch(1.0000 0.0000 89.876)` |
| **Secondary (Tan — surface/tint only)** | `--secondary` | `#D2B078` | `oklch(0.7744 0.0830 79.524)` |
| **Secondary Foreground (Charcoal on Tan)** | `--secondary-foreground` | `#1F1F1F` | `oklch(0.2393 0.0000 89.876)` |
| **Accent (Pale Tan)** | `--accent` | `#F1E4CC` | `oklch(0.9229 0.0348 82.909)` |
| **Accent Foreground (Charcoal)** | `--accent-foreground` | `#1F1F1F` | `oklch(0.2393 0.0000 89.876)` |
| **Muted Surface (Warm Sand)** | `--muted` | `#F1E8D9` | `oklch(0.9340 0.0222 80.686)` |
| **Muted Text (Warm Grey)** | `--muted-foreground` | `#5C5147` | `oklch(0.4427 0.0216 64.515)` |
| **Neutral Text / Foreground (Charcoal)** | `--foreground`, `--card-foreground`, `--popover-foreground` | `#1F1F1F` | `oklch(0.239 0.0000 89.876)` |
| **App Canvas (Cream)** | `--background` | `#F8F2E8` | `oklch(0.9631 0.0148 80.708)` |
| **Card / Modal Surface** | `--card`, `--popover` | `#FFFFFF` | `oklch(1.000 0.0000 89.876)` |
| **Border / Input (Warm Border)** | `--border`, `--input` | `#E5D9C6` | `oklch(0.8898 0.0287 79.464)` |
| **Sidebar Surface (Maroon)** | `--sidebar` | `#571C2B` | `oklch(0.3231 0.0881 7.898)` |
| **Sidebar Foreground (Cream)** | `--sidebar-foreground` | `#F8F2E8` | `oklch(0.9631 0.0148 80.708)` |
| **Sidebar Primary Accent (Tan)** | `--sidebar-primary` | `#D2B078` | `oklch(0.7744 0.0830 79.524)` |
| **Sidebar Primary Foreground (Charcoal)** | `--sidebar-primary-foreground` | `#1F1F1F` | `oklch(0.2393 0.0000 89.876)` |
| **Sidebar Hover / Active** | `--sidebar-accent` | `#6E2A3B` | `oklch(0.3878 0.0978 7.337)` |
| **Sidebar Accent Foreground (Cream)** | `--sidebar-accent-foreground` | `#F8F2E8` | `oklch(0.9631 0.0148 80.708)` |
| **Sidebar Border** | `--sidebar-border` | `#7A3A4A` | `oklch(0.4363 0.0906 5.741)` |
| **Sidebar Focus Ring (Tan)** | `--sidebar-ring` | `#D2B078` | `oklch(0.7744 0.0830 79.524)` |
| **Focus Ring (Maroon)** | `--ring` | `#571C2B` | `oklch(0.3231 0.0881 7.898)` |
| **Base Radius** | `--radius` | `10px` (`0.625rem`) | `rounded-lg` (controls), `rounded-xl` (cards/dialogs) |

### Strict Token Rules
- **Tan Is a Surface/Tint Colour Only:** Tan (`#D2B078`) is a surface/tint colour only — never text, never a button background carrying light text. Tan supports charcoal text at 8.02:1. Maroon (`#571C2B`) is the primary CTA/heading/ring colour (white text 13.07:1, on cream 11.74:1). Cream (`#F8F2E8`) is the canvas.
- **No Hardcoded Hex Values:** Never write raw hex colors (`#571C2B`, `#D2B078`, `#F8F2E8`, `#1F1F1F`, etc.) in TSX components or page files. Always reference semantic Tailwind tokens (`bg-primary`, `bg-secondary`, `bg-background`, `bg-card`, `bg-sidebar`, `text-foreground`, `text-muted-foreground`, `border-border`).
- **No `teal-*` or `emerald-*` Utility Classes:** `teal-*` and `emerald-*` utility classes (`bg-teal-700`, `text-emerald-700`, etc.) are **banned** in all new UI work and refreshed components. Use `bg-primary`, `bg-secondary`, `text-success`, and semantic tokens instead.

### Action Hierarchy
- **Primary Submit / Save Actions**: `variant="default"` (`bg-primary text-primary-foreground hover:bg-primary/90`).
- **Secondary / Cancel Actions**: `variant="outline"` (`border bg-background hover:bg-accent`).
- **Destructive Actions** (e.g. Delete, Void, Terminate): `variant="destructive"`.

### Typography & Contrast
- Standard clean sans-serif UI font stack.
- **Tabular Numerals**: Enforce `tabular-nums` on all currency, timestamps, dates, counters, and table numeric cells.
- **Contrast**: Maintain WCAG 2.1 AA contrast ratio (>= 4.5:1 for normal text, >= 3:1 for large text and interactive UI boundaries). Verified palette ratios: white-on-maroon `13.07:1`, maroon-on-cream `11.74:1`, charcoal-on-tan `8.02:1`, warm-grey-on-cream `6.93:1`, tan-on-maroon `6.36:1`, charcoal-on-white `16.48:1`. Tan is never a text colour on light surfaces.
- **Copy Restraint**: Avoid gratuitous em dashes (`—`), filler buzzwords, or marketing hyperbole in operational HR interfaces.

---

## 3. Data Tables & Lists

- **Container Structure**: Wrap data tables in `overflow-x-auto max-h-[70vh] overflow-y-auto` inside `<Card><CardContent className="p-0">`.
- **Sticky Headers**: Implement sticky `<thead>` headers (`sticky top-0 bg-muted/80 backdrop-blur z-10`) with semantic `<th scope="col">`.
- **Column Alignment**: Text aligned left; numerical, monetary, and date values aligned right; action buttons aligned right or center.
- **Tenant & Role Scoping in Tables**: Omit unauthorized columns (e.g. Base Salary for HR or Staff) both server-side and in `<thead>`/`<tbody>`. Adjust empty-state `colSpan` dynamically to match rendered columns.
- **Pagination & Bounds**: Always display page controls or bounding metadata (`Showing X to Y of Z records`).

---

## 4. Form Controls & Accessibility

- **Explicit Labeling**: Every input, select, textarea, and switch must pair an explicit visible `<Label htmlFor="element-id">` matching the control's `id` and `name`.
- **Button Semantics**: Set `type="button"` on non-submitting triggers (e.g. Cancel buttons, filter toggles, dialog triggers). Set `type="submit"` exclusively inside `<form onSubmit={...}>` for Enter-key submission.
- **Error States & ARIA**:
  - Bind `aria-invalid={Boolean(error)}` on invalid form fields.
  - Link error descriptions via `aria-describedby="element-id-error"`.
  - Render error messages in accessible live regions using `role="alert"` and `aria-live="polite"`.
- **Touch Target Sizing**: Ensure interactive controls have an effective minimum hit target of 44×44px on mobile viewports.

---

## 5. Modals & Dialogs (`Dialog`)

- **Primitives**: Use `@/components/ui/dialog` (Radix Dialog primitive) for blocking confirmations, edit drawers, and modal forms.
- **Focus Management**:
  - Radix handles focus trapping and return focus automatically.
  - Set `autoFocus` on the first interactive input inside the modal.
  - Ensure `Esc` key and backdrop click dismiss non-critical modals.
- **Accessible Titles**: Every dialog must include a visible or screen-reader accessible `<DialogTitle>` and optional `<DialogDescription>`.
- **Sensitive Step-Up Actions**: For sensitive actions (e.g. Mark Paid, salary adjustments):
  - Session email must remain read-only.
  - Clear password/credentials state immediately upon dialog dismissal, cancellation, or successful execution.
  - Never log, store in local storage, or transmit credentials outside the secure auth payload.

---

## 6. Responsive Design & Layouts

- **Breakpoints**: Mobile-first responsive layouts using standard Tailwind breakpoints (`sm: 640px`, `md: 768px`, `lg: 1024px`, `xl: 1280px`).
- **Form Layouts**: Multi-column forms must collapse gracefully to single-column (`grid-cols-1 md:grid-cols-2`) on small screens.
- **No Horizontal Page Overflow**: Ensure main containers (`max-w-7xl`, `w-full`) never force horizontal scroll on mobile; horizontal scroll is confined strictly to data tables (`overflow-x-auto`).

---

## 7. UX Quality & Interaction Design

- **Restraint Over Decoration**: Zero unsolicited animations, pulse effects, or decorative floating graphics. Transitions must be minimal and functional (e.g., standard opacity or height transitions on accordions/dropdowns).
- **Reduced Motion**: Respect system preferences:
  ```css
  @media (prefers-reduced-motion: reduce) {
    * {
      animation-duration: 0.01ms !important;
      transition-duration: 0.01ms !important;
    }
  }
  ```
- **Empty States**: Render informative, clean empty states (an icon, a clear explanatory heading, and an optional creation button) whenever lists or tables contain zero items. Never render blank white voids.
- **Loading Indicators**: Disable submit buttons and display a spinning `Loader2` during asynchronous submissions to prevent duplicate form submissions.

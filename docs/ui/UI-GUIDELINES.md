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

### Monochrome & Gold Pop Brand Palette (LEAN Brand — HEX Source of Truth -> Derived OKLCH)
UniHR uses a monochrome zinc palette in `src/app/globals.css` with a restrained brand gold accent (`--brand-gold`), wired through `@theme inline` to Tailwind v4 `--color-*` utilities. **Gold is reserved for brand identity only** (notification dots, progress bars, active indicators, small brand accents); CTA buttons remain jet black (`--primary`). **Green is used exclusively for semantic success** (`--success`). **HEX values are the source of truth**; OKLCH values are derived from them.

| Role | CSS Token | Light HEX / OKLCH | Dark HEX / OKLCH |
| :--- | :--- | :--- | :--- |
| **App Canvas** | `--background` | `#F4F4F5` / `oklch(0.967 0.001 286.4)` | `#09090B` / `oklch(0.141 0.004 285.8)` |
| **Card / Modal Surface** | `--card`, `--popover` | `#FFFFFF` / `oklch(1 0 0)` | `#18181B` / `oklch(0.21 0.006 285.9)` |
| **Border / Input** | `--border`, `--input` | `#E4E4E7` / `oklch(0.92 0.004 286.3)` | `#27272A` / `oklch(0.274 0.006 286.0)` |
| **Primary Text** | `--foreground`, `--card-foreground`, `--popover-foreground` | `#09090B` / `oklch(0.141 0.004 285.8)` | `#FAFAFA` / `oklch(0.985 0 0)` |
| **Secondary / Muted Text** | `--muted-foreground` | `#71717A` / `oklch(0.552 0.014 285.9)` | `#A1A1AA` / `oklch(0.705 0.015 286.1)` |
| **Primary CTA (Jet Black / White)** | `--primary` | `#18181B` / `oklch(0.21 0.006 285.9)` | `#FAFAFA` / `oklch(0.985 0 0)` |
| **Primary Foreground** | `--primary-foreground` | `#FAFAFA` / `oklch(0.985 0 0)` | `#18181B` / `oklch(0.21 0.006 285.9)` |
| **Secondary / Accent** | `--secondary`, `--accent` | `#FAFAFA` / `oklch(0.985 0 0)` | `#27272A` / `oklch(0.274 0.006 286.0)` |
| **Focus Ring** | `--ring` | `#18181B` / `oklch(0.21 0.006 285.9)` | `#A1A1AA` / `oklch(0.705 0.015 286.1)` |
| **Brand Gold Pop** | `--brand-gold` | `#F5B700` / `oklch(0.814 0.167 83.9)` | `#F5B700` / `oklch(0.814 0.167 83.9)` |
| **Sidebar Surface** | `--sidebar` | `#FFFFFF` / `oklch(1 0 0)` | `#18181B` / `oklch(0.21 0.006 285.9)` |
| **Sidebar Active Pill** | `--sidebar-primary` | `#18181B` / `oklch(0.21 0.006 285.9)` | `#FAFAFA` / `oklch(0.985 0 0)` |
| **Sidebar Border** | `--sidebar-border` | `#E4E4E7` / `oklch(0.92 0.004 286.3)` | `#27272A` / `oklch(0.274 0.006 286.0)` |
| **Chart Scale (Gold -> Zinc)** | `--chart-1`..`--chart-5` | `#F5B700`, `#18181B`, `#52525B`, `#A1A1AA`, `#D4D4D8` | `#F5B700`, `#FAFAFA`, `#A1A1AA`, `#71717A`, `#52525B` |
| **Base Radius** | `--radius` | `10px` (`0.625rem`) | `rounded-lg` (controls), `rounded-xl` (cards/dialogs) |

### Strict Token & Semantic Colour Rules
- **Monochrome & Gold Pop Palette:** Brand surfaces, navigation, buttons, and typography use the monochrome zinc tokens above; `--brand-gold` (`#F5B700`) is used strictly for brand accents, notification dots, progress bars, and active indicators—never for primary CTAs. Chromatic teal/emerald brand classes (`bg-teal-*`, `text-emerald-*`, etc.) are not used for brand chrome.
- **Green Exclusively for Semantic Success:** `--success` (`oklch(0.4318 0.0865 166.9128)` / `#065F46` light with `--success-foreground` `oklch(0.985 0 0)` / `#FFFFFF`; `oklch(0.696 0.17 162.48)` / `#00BC7D` dark with `--success-foreground` `oklch(0.262 0.0095 248.190)` / `#212529`) paired with a check icon (`StatusBadge`) represents semantic success states (approved, paid, completed).
- **Other Semantic Status Colours:** Red (`--destructive`), amber (`--warning`), and blue (`--info`) remain semantic status colours for destructive, warning, and informational states.
- **No Hardcoded Hex Values in Components:** Never write raw hex colors in TSX components or page files. Reference semantic Tailwind tokens (`bg-primary`, `bg-secondary`, `bg-muted`, `bg-background`, `bg-card`, `bg-sidebar`, `text-foreground`, `text-muted-foreground`, `text-success`, `border-border`). Inline hex is permitted only in transactional HTML emails, PDF generators, and web manifest/metadata.

### Action Hierarchy
- **Primary Submit / Save Actions**: `variant="default"` (`bg-primary text-primary-foreground hover:bg-primary/90`).
- **Secondary / Cancel Actions**: `variant="outline"` (`border bg-background hover:bg-accent`).
- **Destructive Actions** (e.g. Delete, Void, Terminate): `variant="destructive"`.

### Typography & Contrast
- Standard clean sans-serif UI font stack.
- **Tabular Numerals**: Enforce `tabular-nums` on all currency, timestamps, dates, counters, and table numeric cells.
- **Contrast**: Maintain WCAG 2.1 AA contrast ratio (>= 4.5:1 for normal text, >= 3:1 for large text and interactive UI boundaries) across Carbon Black (`#212529`) on White (`#FFFFFF`) / Bright Snow (`#F8F9FA`) / Platinum (`#E9ECEF`), Iron Grey (`#495057`) on light surfaces, and White (`#FFFFFF`) / Bright Snow (`#F8F9FA`) on Carbon Black (`#212529`).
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

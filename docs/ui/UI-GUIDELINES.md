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
| **Primary Brand (Emerald 600)** | `--primary` | `#059669` | `oklch(0.596 0.127 163.225)` |
| **Primary Foreground** | `--primary-foreground` | `#FAFAFA` | `oklch(0.985 0 0)` |
| **App Canvas (Slate 50)** | `--background` | `#F8FAFC` | `oklch(0.984 0.003 247.858)` |
| **Card / Modal Surface** | `--card` | `#FFFFFF` | `oklch(1 0 0)` |
| **Sidebar Surface (Slate 900)** | `--sidebar` | `#0F172A` | `oklch(0.208 0.040 265.755)` |
| **Sidebar Foreground** | `--sidebar-foreground` | `#E2E8F0` | `oklch(0.929 0.013 255.508)` |
| **Sidebar Primary Accent** | `--sidebar-primary` | `#059669` | `oklch(0.596 0.127 163.225)` |
| **Sidebar Primary Foreground** | `--sidebar-primary-foreground` | `#FAFAFA` | `oklch(0.985 0 0)` |
| **Sidebar Hover / Active** | `--sidebar-accent` | `#1E293B` | `oklch(0.279 0.041 260.031)` |
| **Sidebar Accent Foreground** | `--sidebar-accent-foreground` | `#F8FAFC` | `oklch(0.984 0.003 247.858)` |
| **Sidebar Border** | `--sidebar-border` | `#1E293B` | `oklch(0.279 0.041 260.031)` |
| **Sidebar Focus Ring** | `--sidebar-ring` | `#059669` | `oklch(0.596 0.127 163.225)` |
| **Focus Ring** | `--ring` | `#059669` | `oklch(0.596 0.127 163.225)` |
| **Base Radius** | `--radius` | `10px` (`0.625rem`) | `rounded-lg` (controls), `rounded-xl` (cards/dialogs) |

### Strict Token Rules
- **No Hardcoded Hex Values:** Never write raw hex colors (`#059669`, `#0F172A`, `#F8FAFC`, etc.) in TSX components or page files. Always reference semantic Tailwind tokens (`bg-primary`, `bg-background`, `bg-card`, `bg-sidebar`, `text-foreground`, `text-muted-foreground`, `border-border`).
- **No `teal-*` Utility Classes:** `teal-*` utility classes (`bg-teal-700`, `text-teal-800`, etc.) are **banned** in all new UI work and refreshed components. Use `bg-primary`, `text-primary`, and semantic tokens instead.

### Action Hierarchy
- **Primary Submit / Save Actions**: `variant="default"` (`bg-primary text-primary-foreground hover:bg-primary/90`).
- **Secondary / Cancel Actions**: `variant="outline"` (`border bg-background hover:bg-accent`).
- **Destructive Actions** (e.g. Delete, Void, Terminate): `variant="destructive"`.

### Typography & Contrast
- Standard clean sans-serif UI font stack.
- **Tabular Numerals**: Enforce `tabular-nums` on all currency, timestamps, dates, counters, and table numeric cells.
- **Contrast**: Maintain WCAG 2.1 AA contrast ratio (>= 4.5:1 for normal text, >= 3:1 for large text and interactive UI boundaries).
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

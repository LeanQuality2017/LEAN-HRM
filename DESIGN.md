# Design System & UI Rules (`DESIGN.md`)

## Stack
- **Framework**: Next.js 16 (App Router), React 19
- **Styling**: Tailwind CSS v4 (`@theme inline` in `src/app/globals.css` is the single source of truth; do not use legacy `tailwind.config.ts` or `hsl(var(...))`).

## Color Palette (Strict)
- **Light Mode**:
  - Canvas (`--background`): `#FAF9F6`
  - Surface / Card (`--card`, `--sidebar`): `#FFFFFF`
  - Primary ink (`--foreground`): `#09090B`
  - Muted ink (`--muted-foreground`): `#64615D`
  - Border (`--border`, `--input`): `#E4E4E7`
- **Brand**:
  - Brand primary (`--brand-brown` / `--primary`): `#5F3A16`
  - Single accent (`--brand-gold`): `#FFC819`
  - Active sidebar tint (`--sidebar-accent`): `#FFF4CF`
- **Dark Mode (`.dark`)**:
  - Canvas (`--background`): `#09090B`
  - Surface (`--card`, `--sidebar`): `#18181B`
  - Border (`--border`, `--input`): `#27272A`
  - Ink (`--foreground`): `#FAFAFA`
  - Accent (`--brand-gold`): `#FFC819`
- **Semantic**:
  - `--success`: `#065F46` (light) / `#00BC7D` (dark)
  - `--warning`: `#8A4B08`
  - `--destructive`: semantic danger token
  - `--info`: semantic info token
- **Bans**:
  - No purple-blue gradients.
  - No decorative dot-grid or fixed-attachment canvas backgrounds (remove/avoid `.cube-canvas` radial dot grids and fixed gradients).
  - No glowing buttons.
  - No emoji icons in UI.

## Typography
- **Primary UI & Headings**: `Outfit` (variable weight 100–900).
- **Numeric / Tabular Data**: KPIs, payroll figures, dates, and counts must use a real monospace font with `tabular-nums` (never alias `--font-mono` to `Outfit`).
- **Ban**: Never use synthetic `-webkit-text-stroke` on display fonts (remove `Poiret One` stroke hacks such as `.font-display-heading`).

## Layout & Hierarchy (Anti-Slop)
- **Break "uniform card-everything"**: Do not wrap every section in identical `rounded-xl border bg-card shadow-xs` boxes. Use flat hairline dividers, clean whitespace, and varied visual density.
- **Consistent Header Architecture**: Use unified `<PageHeader>` across Admin, Manager, and Employee roles on `/dashboard` (no role-divergent oversized hero cards).
- **Restrained Chrome**: Limit wide-tracked uppercase eyebrows (`0.22em`) and `rounded-full` status pills—use them only where scannability genuinely needs them.
- **Icons & Data Integrity**: Use `lucide-react` icons only. Display real data only—never invent fake numbers or duplicate metrics across adjacent widgets.
- **Responsive & Accessibility**: Every view must be clean and readable at `375px` mobile width and pass WCAG text contrast requirements.

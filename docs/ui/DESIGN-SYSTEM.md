# LEAN CUBE workspace

Applies to the authenticated application shell. Keep sign-in pages and business workflows independent.

## Appearance

| Element | Decision |
| --- | --- |
| Sidebar and header | White #FFFFFF, 64px header, 64px icon rail, 248px expanded sidebar |
| Navigation | 20px Lucide icons (#71717A, stroke 1.6) and #52525B labels (weight 400), minimum 44px targets, comfortable spacing |
| Current page | No background fill or indicator bar; active icon in #B77900 (stroke 2.2), active label in #966100 (weight 600, 5.24:1 WCAG AA contrast on #FFFFFF); parent highlighted when child route is active |
| Hover | Icon #27272A (stroke 1.8) and label #27272A (weight 500) with 150ms ease-out transition, no background container or decorative separators; active items retain active styling on hover |
| Canvas | Soft ivory gradient from #FFFDF9 through #FAF7EF to #F5EDDC, subtle texture |
| Typography | Outfit for controls and body, Poiret One for display headings |
| Brand | Use public/icons/lean-logo.png. Reserve gold for small accents. Maintain readable text contrast. |

## Navigation

- Derive visible destinations from role and enabled modules. Hide empty groups and link directly to single destinations. Allow one expanded group at a time. Keep profile and sign-out in the account menu.
- Keep page search, breadcrumbs, notification count, company context and user role accessible. Search only the pages visible to the current user.
- Desktop target behavior: hover, keyboard expansion and pinning reserve the full expanded width. The dashboard must reflow without overlap. Preserve manual pin state and reduced motion. Mobile uses a dismissible overlay with focus return.
- Verify desktop, tablet and mobile with representative roles. Confirm no clipped actions, page-level horizontal scrolling or inaccessible links. Keep wide tables locally scrollable.

This records owner decisions. Verify actual behavior before claiming a task is complete.

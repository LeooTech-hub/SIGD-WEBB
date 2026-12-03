# Administración con alto contraste: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make all `/administracion` screens readable and consistent under the approved light institutional theme.

**Architecture:** Add a shared visual scope class to each administrative page root, then use the existing `portal-redesign.css` stylesheet to override inherited dark glass effects only inside that scope. Preserve existing React behavior, utilities, and page structure.

**Tech Stack:** React, TypeScript, Tailwind CSS v4, existing `portal-redesign.css`.

**Spec:** `docs/superpowers/specs/2026-12-03-administracion-contraste-design.md`

## Global Constraints

- Keep the visual change within `/administracion`.
- Preserve blue institutional accents, clear text contrast, and semantic colors for statuses.
- Avoid effects that obscure content; keep keyboard focus and reduced-motion behavior.
- Do not alter business logic, data, permissions, routes, authentication, or dependencies.
- Do not add or run tests unless the user asks for them.

## Review Focus

- Main surfaces, tables, forms, cards, and alerts resolve to light backgrounds with dark readable text.
- Row hover and disabled states stay distinguishable without fading text.
- Dialogs and drawers remain legible inside the administrative scope.
- Focus indicators remain visible with keyboard navigation.
- Non-administration routes retain their existing visual treatment.

---

### Task 1: Scope and normalize administrative visuals

**Files:**
- Modify: `frontend/src/pages/administracion/AdministracionPage.tsx`
- Modify: `frontend/src/pages/administracion/UsuariosPage.tsx`
- Modify: `frontend/src/pages/administracion/RolesPermisosPage.tsx`
- Modify: `frontend/src/pages/administracion/AuditoriaPage.tsx`
- Modify: `frontend/src/pages/administracion/TablasMaestrasPage.tsx`
- Modify: `frontend/src/pages/administracion/OrganigramaPage.tsx`
- Modify: `frontend/src/pages/administracion/CalendarioLaboralPage.tsx`
- Modify: `frontend/src/pages/administracion/SeguridadPage.tsx`
- Modify: `frontend/src/components/administracion/AuditDetailDrawer.tsx`
- Modify: `frontend/src/styles/portal-redesign.css`

**Interfaces:** Each administrative page root and the audit drawer's portaled dialog root opt into the shared `sigd-admin-page` CSS scope. No component props or application behavior change.

- [ ] Add `sigd-admin-page` to each of the eight administrative `<main>` roots and the audit drawer's `role="dialog"` root, which renders outside those roots through a portal.
- [ ] Add scoped surface, text, form, table, status, button, dialog/drawer, hover, and focus styles in `portal-redesign.css`; ensure the legacy dark rules in `index.css` cannot override those styles within the scope.
- [ ] Inspect `/administracion`, `/administracion/usuarios`, and representative table, form, card, alert, dialog, and drawer states in the remaining routes at desktop and narrow widths. Confirm that other modules retain their current appearance and keyboard focus remains visible.
- [ ] Run the frontend production build and check the output for compilation errors.

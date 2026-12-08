# Record layout customization

The V1 app uses Nyra's standard layouts for lead, account, contact, and opportunity detail pages. This archive preserves the admin designer, per-user editor, layout persistence, and custom card actions. Archived files mirror their original project paths.

Existing layout preferences, named layouts, role assignments, and custom card definitions stay in the database. V1 ignores the saved card layouts. Fields assigned to legacy custom cards appear in Additional details under the existing field access rules.

For a future restoration, review and apply `restore-grid.patch`, followed by `restore-shared.patch` from the project root, then copy the archived `app/`, `components/`, and `lib/` files back to their matching paths. The patch restores the record editor entry points and layout-related changes to shared modules. Add `/admin/record-layout` to `app/admin/AdminNavigation.tsx` if restoring the layout designer. Review the original permissions and verify the record pages and saved field placements before shipping the restored feature.

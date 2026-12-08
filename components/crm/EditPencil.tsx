/* The pencil icon used on every inline "Edit" toggle (components/crm/EditableCard.tsx,
   DemoOutcomeControl.tsx's own Lead Progression header) — the user's own favicon_io asset
   (public/icons/edit-pencil.png, a Twemoji pencil, also used as the site favicon/app icon), not
   one of the SVGs in ./icons.tsx, so the in-app "Edit" affordance and the browser tab icon match. */
export function EditPencil() {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/icons/edit-pencil.png" alt="" width={13} height={13} style={{ display: "block" }} />;
}

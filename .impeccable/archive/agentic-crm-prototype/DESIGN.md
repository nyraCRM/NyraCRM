---
name: Agentic CRM
description: A light CRM workspace for lead qualification, scheduled follow-ups, and deal management.
colors:
  accent: "#5140a4"
  accent-hover: "#3f3087"
  selected: "#eeebfa"
  focus: "#5f4db4"
  text-selection: "#ded6f8"
  nav-selected-line: "#d9d3ef"
  filter-selected-line: "#d8d1f1"
  filter-selected-text: "#4a3896"
  filter-count: "#eeeef5"
  filter-selected-count: "#e0d9f5"
  row-selected-text: "#493695"
  ground: "#f5f5fa"
  surface: "#fff"
  surface-subtle: "#f7f7fb"
  line: "#dedeea"
  line-subtle: "#ececf4"
  control-line: "#bfbfd1"
  ink: "#24253a"
  muted: "#595d73"
  detail-text: "#494c66"
  disabled-icon: "#a9a9bf"
  shell: "#24243f"
  shell-active: "#edeafa"
  shell-text: "#d9d6f0"
  appointment-surface: "#343353"
  appointment-hover: "#474267"
  appointment-line: "#5d587f"
  appointment-heading-icon: "#cac1ee"
  appointment-focus: "#d5c8ff"
  appointment-date-surface: "#eae4fc"
  appointment-date-text: "#493878"
  identity-surface: "#f2effa"
  identity-line: "#e0daf1"
  initials-lavender-surface: "#e8e5f7"
  initials-lavender-text: "#4a3d82"
  initials-blue-surface: "#e5e9f9"
  initials-blue-text: "#3c487f"
  initials-rose-surface: "#f1e7ef"
  initials-rose-text: "#784463"
  initials-sand-surface: "#eee7db"
  initials-sand-text: "#68512d"
  status-new: "#4c4386"
  status-new-surface: "#ebe9fa"
  status-progress: "#79531d"
  status-progress-surface: "#f7eedb"
  status-qualified: "#28634c"
  status-qualified-surface: "#e3f1e7"
  lane-surface: "#efeff7"
  lane-count-surface: "#e3e1f0"
  stage-discovery: "#6f62b6"
  stage-evaluation: "#3e69a5"
  stage-proposal: "#ad723d"
  stage-negotiation: "#448366"
typography:
  display:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "40px"
    fontWeight: 710
    lineHeight: 1.12
    letterSpacing: "-0.035em"
  display-compact:
    fontSize: "27px"
    fontWeight: 710
    lineHeight: 1.12
    letterSpacing: "-0.035em"
  title:
    fontSize: "25px"
    fontWeight: 700
    lineHeight: 1.16
    letterSpacing: "-0.025em"
  amount:
    fontSize: "19px"
    letterSpacing: "-0.02em"
  brand:
    fontSize: "16px"
    fontWeight: 700
    letterSpacing: "-0.025em"
  section-heading:
    fontSize: "15px"
    letterSpacing: "-0.01em"
  follow-up-heading:
    fontSize: "14px"
    fontWeight: 660
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "14px"
    lineHeight: 1.45
  field-value:
    fontSize: "13px"
    fontWeight: 400
  lead-name:
    fontSize: "13px"
    fontWeight: 680
  label:
    fontSize: "12px"
    fontWeight: 650
  status:
    fontSize: "11px"
    fontWeight: 650
    lineHeight: 1.25
  workspace-label:
    fontSize: "11px"
    fontWeight: 600
rounded:
  mark: "9px"
  nav-tab: "7px"
  record-initials: "11px"
  dot: "50%"
  control: "8px"
  panel: "12px"
  card: "10px"
  status: "5px"
  date: "4px"
  track: "3px"
spacing:
  page-inset: "clamp(16px, 3.3vw, 52px)"
  page-max-width: "1520px"
  workspace-columns: "16px"
  pipeline-columns: "12px"
components:
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.surface}"
    rounded: "{rounded.control}"
    padding: "0 13px"
    height: "40px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  button-secondary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 13px"
    height: "40px"
  search-field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 10px 0 35px"
    height: "40px"
  navigation:
    backgroundColor: "{colors.ground}"
    textColor: "{colors.muted}"
    rounded: "{rounded.card}"
    padding: "4px"
  status-new:
    backgroundColor: "{colors.status-new-surface}"
    textColor: "{colors.status-new}"
    typography: "{typography.status}"
    rounded: "{rounded.status}"
    padding: "3px 7px"
  status-progress:
    backgroundColor: "{colors.status-progress-surface}"
    textColor: "{colors.status-progress}"
    typography: "{typography.status}"
    rounded: "{rounded.status}"
    padding: "3px 7px"
  status-qualified:
    backgroundColor: "{colors.status-qualified-surface}"
    textColor: "{colors.status-qualified}"
    typography: "{typography.status}"
    rounded: "{rounded.status}"
    padding: "3px 7px"
  follow-up-strip:
    backgroundColor: "{colors.shell}"
    textColor: "{colors.surface}"
    rounded: "{rounded.panel}"
    padding: "13px"
  record-pane:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
  pipeline-summary:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "15px 18px"
  deal-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "12px"
---

# Design System: Agentic CRM

## Overview

A white horizontal banner frames a cool near-white workspace. The Leads view places scheduled work and the lead register beside an independent record pane. The Pipeline view pairs stage columns with a compact summary of deal value.

## Colors

Indigo marks primary actions, hover and focus. Pale violet distinguishes the current navigation tab, selected filter, selected lead row and record identity block. White surfaces and pale rules separate lists, panels and controls. Appointments use a lighter indigo than the strip, with violet outlines for keyboard focus and light date chips. Initials use lavender, blue, rose and sand.

Lead status chips pair a colored dot and label with a tinted background. New uses lavender, In progress uses amber and Qualified uses green. The stage dots and value segments use the same sequence of violet, blue, ochre and green for Discovery, Evaluation, Proposal and Negotiation.

## Typography

Use the system sans-serif stack across headings, controls and records. The page title is 40px and drops to 27px at 650px. Record names in the detail pane are 25px. Table cells and editable field values use 13px, while column headings and field labels use 12px. Counts, follow-up dates and currency figures use tabular numerals where they align for scanning.

## Layout

The banner and workspace share a centered 1520px maximum width. Their horizontal inset scales from 16px to 52px, then becomes 12px at 450px. The desktop banner is at least 64px tall, with the brand on the left, navigation centered and role preview on the right. The page heading pairs the title with search and, on the Leads view, New lead.

With a record pane open above 920px, the lead workspace uses a flexible main column and a detail column sized to 28% with a 310px minimum. A 16px gap divides the columns. The pipeline board uses four columns with 12px gaps.

| Viewport | Adaptation |
| --- | --- |
| 921–1120px | With the detail pane open, hide the table’s Follow-up column. |
| 920px and below | Opening a lead replaces the list with the detail pane and a Leads return control. The pipeline moves to two columns. |
| 650px and below | The banner stays horizontal and hides the role caption. Search and actions wrap below the title. Hide the Owner and Follow-up columns, make the collapsed appointment strip horizontally scrollable with snap, and stack the pipeline summary. |
| 450px and below | Hide the navigation icons and show company names beneath lead names. The table keeps lead and status columns. The pipeline moves to one column. |
| 350px and below | Tighten the banner spacing and hide the filter counts. |

## Elevation & Depth

Tonal fills and one-pixel borders establish separation. The follow-up strip provides the strongest tonal emphasis. The record identity block adds a soft violet field within the white pane. Keyboard focus uses a 2px violet outline with a 2px offset, with a lighter outline on dark appointment buttons.

## Shapes

Controls use 8px corners and workspace panels use 12px corners. Deal cards use 10px corners. The banner mark uses 9px corners and shifts to the 7px navigation radius at 450px. Status chips, date labels and pipeline segments use smaller corners to keep dense rows and charts compact.

## Components

- **Horizontal banner.** A compact indigo brand mark, text-and-icon view tabs and a native role select share one row. The selected view has a violet tint and border.
- **Buttons and fields.** Primary actions use a solid indigo fill that darkens on hover. Secondary buttons use a white fill and visible border. Search and form fields share the same white fill, control border and 40px minimum height. Button fills transition for 160ms with reduced-motion support.
- **Follow-up strip.** In the unfiltered lead view, the first three dated appointments appear in date order with lead name, company and a date chip. Show all reveals the full schedule in a wrapping grid, and Show fewer collapses it. Each appointment opens and focuses its lead record. Closing the record returns focus to the appointment.
- **Lead register and record pane.** Status filters sit above ruled rows with initials and status chips. The detail pane groups identity, company, owner and source above qualification fields and notes. The new-lead form opens in the same pane.
- **Pipeline summary and cards.** A segmented strip shows each stage’s share of total deal value. Its colors correspond to the stage markers in the board below. Cards show company, contact, amount, next step and owner, with a native stage selector.

---
name: Nyra CRM
description: A shared horizontal workspace for outreach, opportunity management, and engagement signals.
colors:
  navigation: "#FFF9EF"
  navigation-dark: "#0F1830"
  accent: "#FF6B5B"
  accent-dark: "#FF6B5B"
  background: "#F4EDE0"
  background-dark: "#14213D"
  surface: "#FFF9EF"
  surface-dark: "#0F1830"
  ink: "#14213D"
typography:
  brand:
    fontFamily: "Nyra Barlow Condensed"
    fontSize: "17px"
    fontWeight: 800
  body:
    fontFamily: "Inter"
    fontSize: "13px"
  navigation:
    fontFamily: "Inter"
    fontSize: "13px"
    fontWeight: 600
  page-heading:
    fontFamily: "Inter"
    fontSize: "28px"
    fontWeight: 700
  section-heading:
    fontFamily: "Inter"
    fontSize: "14px"
    fontWeight: 700
  label:
    fontFamily: "Inter"
    fontSize: "12px"
    fontWeight: 600
  metric:
    fontSize: "20px"
  display:
    fontSize: "48px"
  shortcut:
    fontSize: "10px"
rounded:
  control: "6px"
  mark: "8px"
  group: "10px"
---

# Nyra CRM design

<!-- impeccable:design-map -->
Name: Nyra CRM
Colors: navigation #FFF9EF, navigation-dark #0F1830, accent #FF6B5B, accent-dark #FF6B5B, background #F4EDE0, background-dark #14213D, surface #FFF9EF, surface-dark #0F1830, ink #14213D
Fonts: Nyra Barlow Condensed (brand); Inter (workspace navigation, headings, body and labels)
Radius: control 6px, mark 8px, group 10px
Map: app/globals.css
Full: .impeccable/design-full.md (read a section when you need its detail)

## Typography

Workspace text uses a compact role scale: 28px page titles, 14px section headings, 13px body text, and 12px labels. Use the `--type-page`, `--type-heading`, `--type-body`, and `--type-label` tokens for these roles. Use 20px for compact metrics, 28px for primary metrics, and fluid 32–48px display text on standalone screens. Keep monospace for data and shortcuts; let long labels wrap.

## Components

- **Navigation:** The shared horizontal banner groups the workspace switcher, section links, and tools on a theme-aware surface. The active mode and section use navy with cream text; coral remains the accent. At 760px the navigation and tools share a row; at 500px a native picker replaces the section links.
- **Buttons:** Pill actions use 8px by 14px padding, a subtle border and a theme-aware surface. Dark and coral variants mark stronger actions. Hover lifts an enabled button slightly; disabled actions are muted.
- **Tabs and chips:** Tabs sit in a pill-shaped group; the selected tab uses the current text color as its background. Status badges are rounded pills, while compact metadata chips use 6px corners and monospace labels.
- **Cards:** Theme-aware surfaces use a 14px radius, a light border and a soft shadow. Card headings have 13px by 18px padding and a divider; card bodies generally use 16px by 18px. Dashboard chart columns share a 16px gap and stack at 920px.
- **Fields:** Labels sit above full-width inputs, selects and textareas. Controls use 6px corners and 8px by 10px padding; focus adds a coral border and soft ring. Keyboard focus uses a visible coral outline.
- **Dialogs and tables:** Dialogs use the card surface and a stronger shadow, with separated header, body and footer. Workspace tables use sentence-case headers on a subtly tinted surface and scroll horizontally when their content exceeds the available width.

---
name: Nyra CRM
description: A shared horizontal workspace for outreach, opportunity management, and engagement signals.
colors:
  navigation: "#FF6B5B"
  navigation-dark: "#FF6B5B"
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
    fontFamily: "Nyra Barlow Condensed"
    fontSize: "13px"
    fontWeight: 700
  shortcut:
    fontSize: "10px"
rounded:
  control: "6px"
  mark: "8px"
  group: "10px"
---

# Nyra CRM design

## Overview

A compact horizontal banner connects the Outreach, Deals, and Engine workspaces. The port keeps the Engine screens and their shared record and field components.

## Colors

Use the Nyra palette from `app/globals.css`: coral `#FF6B5B`, navy `#14213D`, stock navy `#0F1830`, and cream `#F4EDE0`. Keep the dark navy ink on coral navigation, and cream on the active navy tab. Status colors retain their meanings. Barlow Condensed carries the brand in headings and navigation; Inter remains the dense body face for comfortable CRM reading. The banner’s perforated lower edge is the sole decorative motif.

## Layout

The top row groups the product name, mode switcher, and workspace tools. The second row provides the destinations for the active workspace. At 760 px and below, the navigation and workspace tools share the second row. Section links scroll horizontally when they exceed the available width. At 500 px and below, the section picker lists the same destinations in a compact native control.

## Components

`AppShell` owns the banner, section navigation, record search, and the main content landmark. The port uses the Engine’s notification and account components. Theme, calendar, settings, and authorized administration are available from Workspace tools. The Admin Console at `/admin` uses the Nyra banner, its own grouped navigation, and a **Back to CRM** link. The admin sections use a native picker on narrow screens.

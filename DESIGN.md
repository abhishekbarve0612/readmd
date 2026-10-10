---
version: alpha
name: readmd
description: A quiet personal reading room extending the existing readmd interface.
colors:
  background: "#faf8f4"
  foreground: "#26231f"
  muted: "#746f66"
  border: "#e8e3d9"
  primary: "#9a4a1f"
  surface: "#f1ede4"
  danger: "#a52f27"
typography:
  prose:
    fontFamily: '"Iowan Old Style", Charter, Georgia, "Times New Roman", serif'
    fontSize: "19px"
    lineHeight: "1.62"
  utility:
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
rounded:
  DEFAULT: "7px"
  dialog: "12px"
spacing:
  reading-width: "38rem"
  mobile-gutter: "24px"
components:
  button:
    minHeight: "44px"
  dialog:
    maxWidth: "480px"
---

# readmd design context

## Overview

Personal product UI for reading long prose on a computer or phone. Preserve the existing readmd warm paper, serif text, rust links, quiet controls, and natural document scrolling. The signature is the book itself: typography and chapter rhythm carry the screen. Library spines encode source format and give distinct books a small visual anchor. No marketing hero, ornamental charts, or card dashboard.

English interface; publication content retains its language. This is not a Japan-market product. Native system fonts avoid network font dependencies and loading shifts.

## Colors

Runtime ownership model B: `apps/web/src/app/globals.css` owns semantic variables. This file mirrors accepted values. Frontmatter background→`--bg`, foreground→`--fg`, muted→`--muted`, border→`--line`, primary→`--accent`, surface→`--surface`, danger→`--danger`. All shared components consume those variables. The existing muted text is darkened for readable small labels. Dark and sepia themes remap roles without changing hierarchy.

## Typography

Serif book content and titles; system sans controls and source labels. Default prose 19px/1.62, adjustable from 14–28px. Headings remain part of the document and are not promoted into app banners. Maximum default measure is 38rem. Preserve authored emphasis; avoid invented emphasis.

## Layout

Library max width 920px with a flat book list. Desktop contents sidebar 250px; below 900px contents moves to a dialog. Reader document scroll owns the page. Phone gutters 24px, safe-area-aware. Wide code/tables scroll inside their own surfaces; prose wraps.

## Elevation & Depth

Hairline borders separate app controls. Only dialogs have significant elevation and a dimmed backdrop. Book spines have a small edge shadow; reader paragraphs do not have cards or shadows.

## Shapes

7px action radius, 12px dialog radius. Rectangular book spines contrast with restrained controls. No decorative gradients or glass surfaces.

## Components

Canonical owners: shared `Dialog`, `.button`, `.icon-button`, `.message`, `.contents-list`, semantic `ContentBlock`, and global scrollbar tokens. Dialog uses native HTML dialog focus management, Escape, and focus return. Native select is accepted for conversion profile selection. Inline errors stay visible with recovery actions; status uses a live region. Loading preserves the library header. Touch controls are at least 40–44px tall; focus rings and disabled states are explicit. Motion is limited to short state changes and disabled for reduced motion.

## Do's and Don'ts

- Keep reading text primary and navigation quiet.
- Preserve stable paragraph anchors when typography changes.
- Keep local conversion status separate from reading controls.
- Do not execute publication HTML or scripts.
- Do not add cloud-service or model details to ordinary reading flows.

## Optional sync

SyncControls reuses the shared native Dialog, buttons, fields, errors, and muted utility text in library and reader. Sign-in explicitly adopts local books; account status and recovery stay in this compact dialog. Content conflicts retain named copies and show a persistent notice. Cloud content updates preserve the active paragraph anchor. Account sign-out/switching returns to the selected account or local library through a page reload.

Hosted reader mode: Vercel displays the existing reading interface without import, conversion, removal, migration, or chapter-edit controls. The empty library explains local book preparation and automatic sharing. Reading settings, bookmark/progress saves, and export retain the same design; hosted SyncControls shows automatic status and Refresh library without account controls. Local mode retains full book management.

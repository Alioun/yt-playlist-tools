---
name: Perchling on YouTube
colors:
  menu: "#ffffff"
  text: "#0f0f0f"
  dark-menu: "#282828"
  dark-text: "#f1f1f1"
  light-shadow: "rgba(0,0,0,.1)"
  dark-shadow: "rgba(0,0,0,.5)"
  hover: "rgba(127,127,127,.15)"
---

# Perchling controls on YouTube

## Overview

Keep the video visible. Put actions beside the card or watch button that opened them. Use the existing [watch menu](src/site/popovers/watch-menu.ts) and [toaster](src/site/kit/toaster/) for choices and results.

## Colors

Follow YouTube's light or dark theme. Use the menu and text colors above. The watch menu highlights hovered and focused rows with a translucent gray.

## Typography

Menu rows use Roboto with Arial and sans-serif fallbacks at 14px with a 20px line height.

## Layout

The watch menu is 280px wide. Rows have 16px of horizontal padding and a minimum height of 40px. Keep the menu within the viewport and scroll long lists.

## Elevation and depth

The menu uses a shadow with a 4px vertical offset and a 32px blur.

## Shapes

The menu has 12px corners. Keep the thumbnail button in the user's chosen corner when available.

## Components

A menu row names its action. A toast reports the outcome and offers Undo only when Perchling can identify the entry it would remove.

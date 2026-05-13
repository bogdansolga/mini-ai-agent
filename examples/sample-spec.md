# Add Dark Mode to Personal Website

## Goal

Add a dark/light mode toggle to my personal portfolio website. Users should be able to switch themes with a button in the header, and their preference should persist across page reloads using browser storage.

## Requirements

- Add a toggle button in the header (sun/moon icon or text)
- Apply a dark color scheme to all pages (background, text, accents)
- Persist theme preference to localStorage
- Default to system preference if user hasn't chosen yet
- Ensure at least 4.5:1 contrast ratio on all text (WCAG AA)

## Constraints

- Must work on the existing static HTML/CSS site with no framework upgrade
- Cannot add new npm dependencies (only use vanilla JS)

## Open Questions

Should the dark mode also apply to embedded code syntax highlighting blocks, or leave them as-is?

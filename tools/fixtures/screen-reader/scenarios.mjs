// Things a person does in the popup and settings. Each step is recorded with NVDA's words and where the focus went.
// open: load a page. to: press Tab until the control with this name. key: press a key. keys: press it n times.
const open = file => ({ open: file })
const to = (name, role) => ({ to: name, role })
const key = (name, times = 1) => ({ key: name, times })

export const scenarios = {
  "popup-tab": [
    open("popup.html"),
    to("YouTube", "tab"), key("ArrowRight"), key("Tab", 3), key("Shift+Tab", 3), key("ArrowLeft"),
    to("Details"), key("Enter"), key("Tab", 6),
    open("popup.html"),
    to("Details"), key("Enter"), to("Save to…"), key("Enter"), key("Tab", 8), key("ArrowDown", 2), key("Escape", 2), key("Tab"),
    open("popup.html"),
    to("Recent adds"), key("Enter"), key("Tab", 2), key("Escape"), key("Tab"),
    to("Auto-add", "button"), key("Enter"), key("Tab", 4),
    open("popup.html"),
    to("Queue button on thumbnails", "switch"), key("Space", 2),
    to("Gather tabs", "button"), key("Enter"), key("Tab", 5),
    open("popup.html"),
    to("Pause"), key("Enter"), key("Tab"), key("Shift+Tab"), key("Enter"),
    to("Gather", "button"), key("Enter")
  ],
  "popup-shortcuts": [
    open("popup.html"),
    to("Playlist shortcuts", "button"), key("Enter"), key("Tab", 5), key("Enter"), key("Tab"),
    open("popup.html"),
    to("Playlist shortcuts", "button"), key("Enter"), to("Add shortcut"), key("Enter"), key("Alt+Digit7"), key("Tab", 2)
  ],
  "keys": [
    open("options.html#youtube"),
    to("Record Cook"), key("Enter"), key("Alt+Digit7"), key("Tab"),
    open("options.html#youtube"),
    to("Record Cook"), key("Enter"), key("Alt+Digit2"), key("Tab", 2), key("Escape"), key("Tab"),
    open("options.html#youtube"),
    to("Record Watched"), key("Enter"), key("Escape"), key("Tab"), key("Enter"), key("Tab"),
    open("options.html#youtube"),
    to("Record Focus"), key("Enter"), key("Tab", 2)
  ],
  "rows": [
    open("options.html#youtube"),
    to("Remove this shortcut"), key("Enter"), key("Tab", 2), key("Shift+Tab", 2),
    open("options.html#youtube"),
    to("Remove this shortcut"), key("Enter"), to("Undo"), key("Enter"), key("Tab", 2),
    open("options.html#youtube"),
    to("Add shortcut"), key("Enter"), key("Alt+Digit8"), key("Tab", 3),
    to("Name of this shortcut"), key("KeyA"), key("Tab")
  ],
  "chooser": [
    open("options.html#youtube"),
    to("Saves to on Perchling Demo: Recipes to try"), key("Enter"), key("Tab", 4), key("Escape", 2),
    open("options.html#youtube"),
    to("Quick-save playlist: Recipes to try"), key("Enter"), key("ArrowDown", 3), key("Enter"), key("Tab"),
    open("options.html#youtube"),
    to("New playlist"), key("Enter"), key("Tab", 3), key("Escape", 2), key("Tab"),
    to("Options for Finished"), key("Enter"), key("Tab", 5)
  ],
  "controls": [
    open("options.html#youtube"),
    to("Auto-add", "switch"), key("Space"), key("Tab"), key("Shift+Tab"), key("Space"),
    to("Recipes to try", "checkbox"), key("Space", 2),
    to("Default required percentage", "slider"), key("ArrowRight", 2), key("Tab"), key("Digit7"), key("Tab"),
    to("Position on thumbnails"), key("ArrowDown", 2),
    to("A playlist"), key("ArrowUp"), key("ArrowDown"), key("Tab"),
    open("options.html#appearance"),
    to("System"), key("ArrowDown", 2),
    open("options.html#youtube"),
    to("YouTube Music", "link"), key("Enter"), key("Tab"),
    to("YouTube Music section"), key("Space", 2)
  ],
  "privacy": [
    open("options.html#privacy"),
    to("Withdraw and pause everything"), key("Enter"), key("Tab", 3), key("Escape", 2),
    open("options.html#privacy"),
    to("Clear all data…"), key("Enter"), key("Tab", 3), key("Shift+Tab", 2), key("Escape", 2),
    open("options.html#privacy"),
    to("Clear all data…"), key("Enter"), to("Cancel"), key("Enter"), key("Tab"),
    open("options.html#privacy"),
    to("Withdraw and pause everything"), key("Enter"), key("Tab", 1), key("Enter"), key("Tab", 2)
  ],
  "report": [
    open("options.html#diagnostics"),
    to("Copy"), key("Enter"),
    to("Report a problem"), key("Enter"), key("Tab"), key("ArrowDown", 2), key("Tab", 7), key("Escape", 2), key("Tab"),
    to("Detailed console log"), key("Space"),
    open("options.html#accounts"),
    to("Remove"), key("Enter"), key("Tab", 3), key("Shift+Tab", 2), to("Cancel"), key("Enter"), key("Tab"),
    open("options.html#accounts"),
    to("Remove"), key("Enter"), key("Tab"), key("Enter"), key("Tab"),
    open("options.html#everywhere"),
    to("Settings sync"), key("Space"), key("Tab", 3)
  ],
  // The toolbar popup itself. The page behind it can't see into it, so these steps hold NVDA's words only.
  "real-popup": [
    open("options.html#about"), { popup: true }, key("Tab", 22), key("Escape"), key("Tab"),
    { popup: true }, key("Tab"), key("Tab"), key("Tab"), key("Tab"), key("ArrowDown", 12), key("Escape")
  ],
  "first-popup": [
    { clear: true },
    open("options.html#about"), { popup: true }, key("Tab", 5), key("Space"), key("ArrowDown", 14), key("Tab", 4), key("Escape"), key("Tab", 2)
  ]
}

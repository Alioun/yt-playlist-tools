// Things a person does in the popup and settings. Each step is recorded with NVDA's words, the focus and the status texts.
// open: load a page. to: press Tab until the control with this name. until: press Tab until NVDA says this. key: press it n times.
const open = file => ({ open: file })
const to = (name, role) => ({ to: name, role })
const until = words => ({ until: words })
const key = (name, times = 1) => ({ key: name, times })
const popup = { popup: true }
const about = open("options.html#about")

export const scenarios = {
  "real-popup-1": [
    about, popup, until("Queue button on thumbnails, switch"), key("Space", 2), until("Pause, button"), key("Space", 2), key("Escape"),
    about, popup, until("Watch-page button, switch"), key("Space", 2), until("Gather tabs, button"), key("Enter"), key("Tab", 3), key("Escape"),
    about, popup, until("Gather, button"), key("Space"), key("Tab"), key("Escape")
  ],
  "real-popup-2": [
    about, popup, until("Recent adds, button"), key("Enter"), key("Tab"), key("Escape"), key("Tab"),
    about, popup, until("Auto-add, button"), key("Enter"), until("check box"), key("Space"), key("Tab"), key("Shift+Tab"),
    about, popup, until("Playlist shortcuts, button"), key("Enter"), until("Remove this shortcut"), key("Enter"), key("Tab", 2),
    about, popup, until("Playlist shortcuts, button"), key("Enter"), until("Add shortcut"), key("Enter"), key("Tab"), key("Shift+Tab", 6)
  ],
  "real-popup-3": [
    about, popup, until("Playlist shortcuts, button"), key("Enter"), until("Remove this shortcut"), key("Enter"), key("Tab", 2),
    about, popup, until("Playlist shortcuts, button"), key("Enter"), until("Add shortcut"), key("Enter"), key("Tab"), key("Shift+Tab", 5),
    about, popup, until("Gather, button"), key("Space"), key("Tab")
  ],
  // Nothing is stored before these steps, as after an install.
  "new-install": [
    about, popup, until("Queue button on thumbnails, switch"), key("Space"), key("Tab", 6), key("Escape"), key("Tab"),
    about, popup, until("Review, button"), key("Space"), key("ArrowDown", 6)
  ],
  "real-keys": [
    open("options.html#youtube"), to("Record Cook"), key("Enter"), key("Alt+Digit7"), key("Tab"), key("Shift+Tab"),
    open("options.html#youtube"), to("Record Cook"), key("Enter"), key("Alt+Digit2"), key("Shift+Tab"), key("Tab"), key("Tab"), key("Enter"), key("Tab"),
    open("options.html#youtube"), to("Record Watched"), key("Enter"), key("Escape"), key("Tab"), key("Enter"), key("Tab"), key("Shift+Tab")
  ],
  "real-rows": [
    open("options.html#youtube"), to("Remove this shortcut"), key("Enter"), key("Tab", 2),
    open("options.html#youtube"), to("Remove this shortcut"), key("Enter"), to("Undo"), key("Enter"), key("Tab"),
    open("options.html#youtube"), to("Add shortcut"), key("Enter"), key("Shift+Tab", 5)
  ],
  "real-controls": [
    open("options.html#youtube"), to("Auto-add", "switch"), key("Space", 2), to("Recipes to try", "checkbox"), key("Space"), key("Tab"), key("Shift+Tab"),
    open("options.html#youtube"), to("Default required percentage", "textbox"), key("Digit7"), key("Tab"),
    to("Position on thumbnails"), key("ArrowDown", 2),
    open("options.html#youtube"), to("Quick-save playlist: Recipes to try"), key("Enter"), key("ArrowDown"), to("Finished", "checkbox"), key("Enter"), key("Tab"),
    open("options.html#music"), to("YouTube Music section"), key("Space", 2)
  ],
  "real-privacy": [
    open("options.html#privacy"), to("Withdraw and pause everything"), key("Enter"), key("Tab", 2), key("Enter"), key("Tab"),
    open("options.html#privacy"), to("Withdraw and pause everything"), key("Enter"), key("Tab"), key("Enter"), key("Tab"),
    open("options.html#privacy"), to("Clear all data…"), key("Enter"), key("Tab"), key("Enter"), key("Tab")
  ],
  "real-report": [
    open("options.html#diagnostics"), to("Copy"), key("Enter"), to("Report a problem"), key("Enter"), to("Copy diagnostics report"), key("Enter"), key("Escape", 2),
    open("options.html#diagnostics"), to("Check now"), key("Enter"),
    open("options.html#accounts"), to("Remove"), key("Enter"), key("Tab"), key("Enter"), key("Tab"),
    open("options.html#everywhere"), to("Settings sync"), key("Space"), key("Tab"), key("Shift+Tab")
  ],
  "sheet": [
    open("popup.html"), to("Details"), key("Enter"), to("Save to…"), key("Enter"), to("Recipes to try", "checkbox"), key("Space"), key("Tab"), key("Shift+Tab"),
    to("Search playlists"), key("KeyZ"), key("Backspace"), key("Escape", 2),
    open("popup.html"), to("Pause"), key("Enter"), to("YouTube", "tab"), key("ArrowRight"), key("Tab")
  ]
}

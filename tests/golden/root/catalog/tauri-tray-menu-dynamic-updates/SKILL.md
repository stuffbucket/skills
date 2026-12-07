---
name: tauri-tray-menu-dynamic-updates
description: "Use when mutating Tauri v2 menus at runtime — stashing `MenuItem` / `CheckMenuItem` / `IconMenuItem` handles in managed state (`AppHandle::manage(MenuRefs { ... })`), calling `set_text` / `set_enabled` / `set_checked` / `set_icon` from background tasks, and rebuilding+swapping the whole menu when you need to insert or remove items (`tray.set_menu(Some(new_menu))` for tray menus, `app.set_menu(new_menu)` for the macOS app menu)."
---

# tauri-tray-menu-dynamic-updates

Golden-corpus stub for `tauri/tauri-tray-menu-dynamic-updates`. The real instructions are not needed to freeze router behaviour.

// The main window's first size: 1280x800 (the Steam Deck's screen, and what every screen is
// designed for), shrunk to fit the screen's usable area (minus the taskbar) so no part of it
// starts off screen. Pure, so it's tested without Electron.

export const WINDOW = { width: 1280, height: 800, minWidth: 1024, minHeight: 600 }

export function firstWindowSize(workArea: { width: number; height: number } | null): { width: number; height: number; minWidth: number; minHeight: number } {
  if (!workArea || !(workArea.width > 0) || !(workArea.height > 0)) return { ...WINDOW }
  const width = Math.min(WINDOW.width, Math.floor(workArea.width))
  const height = Math.min(WINDOW.height, Math.floor(workArea.height))
  return { width, height, minWidth: Math.min(WINDOW.minWidth, width), minHeight: Math.min(WINDOW.minHeight, height) }
}

// Whether to start maximized instead: when the screen has no real room around the window. On
// Wayland the usable area is the whole screen (an app isn't told where the panels are), so on
// a 1280x800 screen the window would start under Plasma's or GNOME's panel; a maximized window
// is fitted to the real usable area by the desktop itself. A window that has to be cut down to
// fit (a 1366x768 laptop) is better maximized too
export const PANEL_ROOM = 64

export function startMaximized(workArea: { width: number; height: number } | null): boolean {
  if (!workArea || !(workArea.width > 0) || !(workArea.height > 0)) return false
  return workArea.width < WINDOW.width + PANEL_ROOM || workArea.height < WINDOW.height + PANEL_ROOM
}

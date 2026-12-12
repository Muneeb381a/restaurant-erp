# ADR 0041 - The till as an installed Windows program

Status: accepted.

## Context
Restaurants want the till as a program they install like any other (a `.exe`), that keeps selling with no internet (ADR 0040) and
gives the customer no source code. The database stays in the cloud, so every screen shows all the data.

## Decision
`apps/desktop` is a small Electron shell (about 80 MB with the Chromium runtime) around the restaurant's own cloud page,
for example `https://<host>/r/<code>/`.
- The page keeps itself on the computer (service worker, ADR 0025) and its sales queue in local storage (ADR 0040), exactly as in a
  browser, but in the program's own profile, which a customer cannot clear by accident from browser settings.
- First start asks once for the restaurant address (`parseAddress`: https, or http only on the local network). It is saved
  in the program's data folder. Menu: Reload, Full screen, Change restaurant address.
- The window can only show that address: other origins are blocked, links to other sites open in the browser; developer tools are
  off; the page runs sandboxed with context isolation. One window per computer.
- No internet and the page was never opened here: a "needs the internet once" page with a Try again button. After the first
  successful open, the program starts and sells with no internet.
- The customer receives only `Restaurant-POS-Setup-<version>.exe` (per-user install, no administrator rights). The restaurant's code
  stays in the cloud; the shell contains only the window logic.
- Build: `pnpm desktop:dist` (output `apps/desktop/release/`). Dependencies added: `electron` (the runtime) and `electron-builder`
  (makes the installer); nothing at runtime beyond Electron.

## Not done / consequences
- A local database with two-way sync was NOT built: it would make a second source of truth (conflicts, tax, numbers) and goes
  against ARCHITECTURE decision 13. The cloud database stays the only one.
- The installer is **not code-signed**: Windows SmartScreen will say "unknown publisher" until a signing certificate is bought
  and set in electron-builder (`win.certificateFile`).
- No automatic update yet: a new installer is run over the old one. Silent printing without the print window is a later step.

> **Superseded in part by ADR 0042:** the program no longer opens a cloud address; it carries its own database and server and opens the till
> from them. The window rules (one instance, locked to the till's own address, devTools off) are unchanged.

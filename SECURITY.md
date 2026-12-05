# Security

Kestrel's Nest starts game servers, installs mods, opens join links and share codes from other
people, and can be managed over the network in headless mode. If you find a way to misuse any
of that, thank you for telling us.

## Reporting a vulnerability

Please report it privately, not in a public issue:

1. Go to this repository's **Security** tab.
2. Press **Report a vulnerability** (GitHub's private reporting).
3. Say what's affected, how to reproduce it, and what someone could do with it.

Only the maintainers see the report. You'll get an answer within a week, usually sooner. Once a
fix is released we'll credit you in the release notes if you'd like.

Please don't test against other people's servers or computers, and don't share the details
publicly until a fixed version is out.

## What counts

Things we especially want to hear about:
- A share code, join link, mod or server log line that makes the app run something, write
  outside the folders it should, or install something you didn't agree to.
- Ways around the headless mode's pairing, roles (full or view-only) or certificate checks.
- Passwords, tokens or webhook links leaking into share codes, reports, logs or the window.
- The updater installing something that isn't a signed release of this app.

Out of scope: problems in the games themselves, their dedicated servers or other people's mods
(report those to their makers), and anything that needs someone to already control your
computer.

## Supported versions

Only the newest release gets security fixes. The app updates itself on Windows and as an
AppImage on Linux; with the .deb or pacman package, install the newest one.

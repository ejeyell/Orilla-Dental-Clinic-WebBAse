# Important configuration and login inventory

## Current prototype login

- Admin username: `admin` (hardcoded in `pages/login.html`)
- First-time setup: open the admin login in a new browser profile and choose a password for the prototype.
- Changed password: saved in the browser's `localStorage` under `orilla-dental-admin-password`
- Login session: saved in `sessionStorage` under `orilla-dental-admin-session`
- There are no database credentials, API keys, email/SMTP credentials, or other service secrets in the project files that were inspected.

This is prototype-only authentication. The `.env` files are not loaded by this app, and values placed in a browser-delivered app cannot be kept secret. Real authentication requires a backend that reads environment variables on the server and verifies credentials there. Do not use this prototype login to protect real patient data.

`importance/.env.example` is a placeholder template for a future server-side implementation. `importance/.env` is intentionally left blank; no real credentials were present to move into it.

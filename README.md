# TenantHop

---

## NOTICE
Most of this is written by Claude. I had a few powershell scripts that I had written myself years ago but with some MS Modules being depreciated they no longer worked and I didn't feel like putting in the effort to fix or rewrite them. 

Recently started using Claude for another project and decided to send Claude the scripts and get it to figure it out for me. TenantHop is the result of that.

---

Switch between Microsoft 365 admin tenants without signing out. Save each tenant's admin login once (encrypted), click the tenant, approve the 2FA, and you're in, each tenant in its own private tab. Close the tab and its sign-in is wiped.

Runs on **Windows** and **Linux**. Everything stays on your computer.

**Using it?** Read the [how-to guide](docs/HOW-TO-USE.md).

---

## Getting the installers

GitHub builds TenantHop automatically ([`.github/workflows/build.yml`](.github/workflows/build.yml)):

| You do | GitHub does | Where to download |
|---|---|---|
| Push to `main` | Runs the tests, builds Windows and Linux installers | **Actions** tab → latest run → **Artifacts** (kept 30 days) |
| Push to `main` with a **new version** in `package.json` | Same, then publishes release `vX.Y.Z` with the installers attached | **Releases** page |
| Publish a release by hand on GitHub | Builds and attaches the installers to it | **Releases** page |
| Actions → *Build TenantHop* → **Run workflow** | Builds on demand | **Artifacts** |

**To publish a new version,** add an entry for it at the top of `src/changelog.json` (plain-English list of changes), change `"version"` in `package.json` (e.g. `1.1.3` → `1.1.4`), and push both to `main`. About 5 minutes later release `v1.1.3` appears on the Releases page with the `.exe`, `.AppImage` and `.deb`, and installed copies of TenantHop offer **Update now**.

- The changelog entry becomes the release notes on GitHub, and installed copies show it in a "What's new" window after updating. The tests fail if the version has no entry.
- Only a version that has never been released publishes anything. Other pushes just build.
- If the tests or a build fail, nothing is published.
- An existing release is never overwritten. To fix a bad release, raise the version again.
- Because the repo is public, every version bump on `main` is published to everyone straight away.

The repo is public, so anyone can download TenantHop from the Releases page.

## Running it from the code (optional)

You only need this to try changes before pushing. Install [Node.js](https://nodejs.org) 22 or newer, then:

```bash
npm install      # downloads Electron and the build tools (once)
npm start        # runs TenantHop
npm test         # runs the automatic checks
npm run lint     # the code checker (needs ESLint: npm install -g eslint)
npm run test:ui  # screen checks: every page and dialog, light and dark (needs Playwright)
npm run dist     # builds an installer for the computer you're on, into dist/
```

---

## How it works: the key parts

TenantHop is an **Electron** app. Electron bundles the Chromium browser engine with Node.js, so one codebase gives you a proper desktop program on Windows and Linux. Teams and VS Code are built the same way.

```
src/
  main.js        The "main process": loads its parts (main/) in order and starts the app
  main/          One file per area: setup (settings), window, tabs, ps (PowerShell), tab-actions,
                 safety (locking), backup-jobs, app-updates, report-runs, report-files, mail, ipc;
                 state.js holds what they share
  preload.js     The narrow bridge between the window and the main process
  vault.js       Saves, loads, encrypts tenants; recycle bin; import/export
  crypto.js      AES-256-GCM encryption and scrypt password hashing
  backups.js     Weekly backups, keeps the newest 6
  autofill.js    Fills the email and password on Microsoft's sign-in page
  tab-preload.js Runs in each tenant tab: turns off passkey prompts
  csv.js         Reads and writes spreadsheets
  portals.js     The "Admin centres" menu links
  idle.js        Decides which unused tenant tabs to close
  updates.js     Checks GitHub for a newer release
  lookup.js      Finds a tenant ID from a domain (Microsoft's public sign-in information)
  mailcheck.js   Mail checks from DNS: MX, SPF (10-lookup limit), DMARC, DKIM by mail provider, fix records
  datacheck.js   Checks saved tenants, reports and backups still open (after an update, and from Settings)
  dnsquery.js    DNS lookups: public resolvers first, then the system's; failures kept apart from "missing"
  report/        Tenant reports
    oauth.js     Sign-in requests for Microsoft's own Graph and Exchange PowerShell apps
    signin.js    Runs that sign-in inside the tenant's tab session (hidden unless you're needed)
    api.js       Read-only Graph and Exchange Online clients (paging, throttling)
    collect.js   Runs the report: each step in order, then the "things to check"
    steps/       The steps: graph.js, exchange.js, threats.js (signs of a compromised account,
                 Defender alerts, sharing), extras.js (app secrets, domain names, billing)
    compromise.js  Weighs the signs: two different serious signs flag an account
    ca.js        Conditional Access gaps: admins MFA doesn't reach, emergency access account
    util.js, billing.js, findings.js   What the steps share; billing; what the report flags
    changes.js   Summary kept with each report: "changes since last time" and search
    skus.js      Friendly licence names
    render.js    Builds the self-contained report page from html.js (shared pieces),
                 tabs/ (one file per report tab) and summary.js (kept with each report)
    store.js     Saves reports encrypted with the vault key
  changelog.json Plain-English changes per version (release notes and "What's new")
  renderer/      The window you see: index.html, its code in one file per area (core.js first,
                 start.js last) and its styles in styles/ (base.css first); index.html loads
                 both in order, and the order matters
    fonts/       Roboto, bundled so the app looks the same everywhere (SIL Open Font Licence)
test/            Automatic checks (run with npm test)
build/icon.png   App icon
```

### 1. Encryption (`vault.js`, `crypto.js`)

- On first run TenantHop creates a random 256-bit **data key**.
- Every tenant (name, domain, email, password, tags, notes) is stored in `vault.dat`, encrypted with that key using **AES-256-GCM**. GCM also detects tampering: a modified file won't open.
- The data key itself is stored in `keyfile.json`, locked by **Windows DPAPI** (or the Linux keyring) through Electron's `safeStorage`. That ties it to your user account on this computer. If you turn on the optional app password, the key is locked with **scrypt** from your password instead.
- Nothing is written to disk unencrypted. Files are written to a temporary file and then renamed, so a crash mid-save can't corrupt them.

### 2. Isolated tabs (`main/tabs.js`)

This is what fixes the "browser gets confused about which tenant" problem.

- Each tenant tab is a `WebContentsView` (a browser view inside the window) with its **own session**: a separate set of cookies and storage.
- The session name has no `persist:` prefix, which means it **only exists in memory**. It is never written to disk.
- The session name includes a timestamp, so reopening a tenant always gets a brand-new session.
- When a tab closes, TenantHop clears its storage, cache and auth data, then destroys it.
- Pop-up windows from an admin page open as extra tabs **sharing that tenant's session**, so you stay signed in to the right tenant. The session is wiped when the last tab using it closes.

### 3. Auto-fill (`autofill.js`)

- Runs only on `https://login.microsoftonline.com` and `https://login.microsoft.com`. Credentials are never typed into any other site.
- Runs in an **isolated world**: it can fill in the page, but the page's own scripts can't see it or the password.
- Adds the admin email as a `login_hint` to Microsoft's sign-in address (`addLoginHint()`, via `webRequest` on each tenant session), so Microsoft skips the email screen. Addresses that already have a hint, or ask to pick an account (`prompt=select_account` / `prompt=login`), are left alone.
- Fills email (if Microsoft still asks), then password, presses "No" on *Stay signed in?*, and **stops if Microsoft shows an error**, so a wrong password is never retried.
- It leaves the 2FA step to you, which is why push approval, app codes and text codes all work.
- While it fills things in, the tab shows a **Signing in…** screen instead of the page. The page reappears when Microsoft is waiting for you (2FA), shows an error, or after 15 seconds at most. The rule is `shouldReveal()` in `autofill.js`.
- Unless the account signs in with a passkey, or has **Also allow a passkey or security key** ticked, `tab-preload.js` tells pages that passkeys aren't supported (the choice reaches it as a `--tenanthop-passkeys` argument). Each account of a tenant gets its own in-memory session, so two accounts of one tenant never share a sign-in.
- A tab forgets its credentials once you're signed in, or after 3 minutes at most. **Sign in again** wipes the tenant's session and starts a fresh auto-filled sign-in. Without it, Windows shows a "choose a security key" dialog on every Microsoft sign-in, because the built-in Chromium doesn't handle Microsoft's passkey check as quietly as Chrome does.
- Once you reach a Microsoft portal, the tab forgets the credentials.

### 4. The window (`renderer/`, `preload.js`)

- The window runs with **context isolation and sandboxing** and has no direct access to files or Node.js. It can only ask the main process for specific things listed in `preload.js` (answered in `main/ipc.js`).
- A strict Content Security Policy stops any outside script from loading.
- The tenant table never receives passwords. They stay in the main process. Copy buttons copy them straight to the clipboard, which is cleared after 30 seconds.
- TenantHop draws its own top bar (`titleBarStyle: 'hidden'`), and Windows/Linux draw the minimise, maximise and close buttons over it (`titleBarOverlay`, recoloured when the theme changes).
- Each tenant's colour and initials come from its name (`tenantColour()` and `initials()` in `renderer/core.js`), so nothing is stored for them.
- `Ctrl+K` opens a palette built in `paletteItems()`: tenants, "tenant + admin centre" (the last word is matched against `portals.js`), and commands.

### Activity log and tenant lookup

- When a tenant's first tab opens, the main process records a session in the vault (`activityStart`); when its last tab closes, the session ends (`activityEnd`). Sessions left open by a crash are marked "end unknown" on the next start. Entries over a year old are dropped. It's inside the encrypted vault, so it's never written in plain text.
- **Look up** fetches `https://login.microsoftonline.com/<domain>/v2.0/.well-known/openid-configuration`, a public Microsoft address that needs no sign-in, and reads the tenant ID from its `issuer`.

### Tenant reports (`report/`)

- **Sign-in:** an OAuth authorisation-code request with PKCE, using Microsoft's public client IDs for *Microsoft Graph Command Line Tools* (`14d82eec-…`) and *Exchange REST API Based PowerShell* (`fb78d390-…`). It runs in a hidden window that shares the tenant tab's private session, so an existing sign-in is reused and the window only appears for consent, MFA or an account picker. Tokens stay in memory for the run and are never saved.
- **Graph** (read-only scopes: `Directory.Read.All`, `UserAuthenticationMethod.Read.All`, `AuditLog.Read.All`, `Policy.Read.All`, `Reports.Read.All`, `DeviceManagementManagedDevices.Read.All`, `SecurityEvents.Read.All`) for the company, users, licences and their renewal dates (`/directory/subscriptions`), roles, MFA methods, groups, devices, Conditional Access and Secure Score.
- **Exchange Online** through the admin API that the ExchangeOnlineManagement v3 module itself uses (`/adminapi/beta/<tenant>/InvokeCommand`), running only `Get-` cmdlets: mailboxes, statistics, CAS settings, permissions, contacts, mobile devices, transport rules, connectors, DKIM, organisation and transport settings, and message trace.
- Each part is collected separately; a part that fails is explained in the report and the rest carries on.
- The page is plain HTML, CSS and a little script with nothing loaded from outside. It's shown in a window with its own session that blocks all network requests.
- Stored as AES-256-GCM files per report in `reports/` in the data folder: `<id>.meta` (list details), `<id>.report` (the page, gzip) and `<id>.snap` (a small summary: users, admins, licences, mailboxes, groups, devices). The newest `.snap` of a tenant is compared with the next report for "Changes since", and the newest per tenant is searched for people.
- Reports run through a queue, up to 3 at once (`REPORT_PARALLEL` in main/report-runs.js). Each one's sign-in (tab sign-in, then Graph and Exchange tokens) takes a turn, one tenant at a time, because it may need you for MFA; reading the tenant then runs alongside the others.
- **Save as PDF** loads the report in a hidden window and uses Chromium's `printToPDF` with the page's print styles (every tab, light colours).

### Mail check (`mailcheck.js`, `dnsquery.js`)

- Ported from the Test-MailAuth PowerShell checks, using Node's DNS resolver instead of `Resolve-DnsName`, so it works on Linux too.
- Queries 1.1.1.1 and 8.8.8.8 first; after one failure it uses the system's DNS. `ENOTFOUND`/`ENODATA` mean "missing"; anything else is a failed lookup and the domain is marked ERROR with no fixes.
- SPF lookups are counted recursively through `include:` and `redirect=` (`a`, `mx`, `ptr`, `exists` count one each).
- DKIM is checked for the provider the MX points to, and any others SPF allows to send: Microsoft 365, Google Workspace, Zoho Mail, Proton Mail, mailbox.org, Tuta, iCloud Mail, Fastmail, IONOS, Hostinger, Migadu and Namecheap Private Email (`PROVIDERS` in `mailcheck.js`: their record names, and values where they're the same pattern for every domain). Yahoo and mail.com don't offer DKIM for your own domain. For any other provider, DKIM is looked for under a few common names, and otherwise reported as not checked.
- In reports, the DKIM values come from `Get-DkimSigningConfig` (`Selector1CNAME`/`Selector2CNAME`). The report's summary keeps the mail domains and DKIM values, so the Mail check page can use them later without signing in.

### 5. Backups (`backups.js`)

- A backup is made after first setup, then weekly (checked on start and hourly), keeping the 6 newest.
- Saved to `TenantHop Backups` beside the install folder, because Windows updates replace the install folder itself.
- A backup is a copy of the encrypted files, so it only restores on the same computer and user account. Encrypted exports are for moving computers.

### 6. Releases and the update check (`updates.js`)

- Publishing a GitHub Release (tag like `v1.2.0`) makes the workflow build and attach the installers.
- The app reads `api.github.com/repos/obtusecoder/tenanthop/releases/latest` when it starts and every 12 hours. If that tag is newer than its own version, it shows an **Update now** bar.
- **Update now** downloads the release's installer (only from this repo's release downloads), checks the size and the SHA-256 digest GitHub publishes, then: on Windows runs it silently (`/S --updated --force-run`) and quits, so it installs over this copy and restarts; for an AppImage replaces the file and relaunches. A `.deb` can't update itself (needs `sudo`), so it opens the release page.
- The tag and the `version` in `package.json` must match.

### Privacy

No telemetry, no accounts, no servers. The only network traffic is the Microsoft pages you open, Microsoft Graph and Exchange Online when you run a report, DNS lookups for Mail check and reports, Microsoft's public tenant lookup when you click **Look up**, and the update check (a read of the public release list; it can be turned off in Settings). You can export or permanently delete everything at any time.

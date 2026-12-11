# TenantHop: how to use it

TenantHop keeps your Microsoft 365 admin logins in one encrypted place and signs you in to each client tenant in its own private tab. No more signing out and closing the browser to switch tenants.

---

## 1. Install

**Windows**

1. Download `TenantHop-Setup-x.x.x.exe` from the repo's **Releases** page.
2. Run it. Windows may say "Windows protected your PC" because the app isn't signed with a paid certificate. Click **More info → Run anyway**.
3. Pick where to install (the default is fine) and finish. TenantHop appears in the Start menu.

**Linux**

- **Ubuntu / Debian:** download the `.deb` and run `sudo apt install ./TenantHop-x.x.x-amd64.deb`. This is the best choice on Ubuntu 24.04 and newer.
- **Other distributions:** download the `.AppImage`, then `chmod +x TenantHop-*.AppImage` and run it.

---

## 2. First start

The first time you open TenantHop it asks one question: **should it also ask for a password when it opens?**

- **No (default):** your logins are encrypted and locked to your Windows (or Linux) user account. Anyone signed in to your computer as you can open TenantHop, but the file is useless anywhere else.
- **Yes:** you also type an app password each time TenantHop opens, and it locks itself after 15 minutes of inactivity (you can change that). **If you forget this password, your saved logins cannot be recovered.**

You can switch between these at any time in **Settings → Security**.

**Getting started.** Until you've done them, a short list on the Tenants page walks you through the first steps: add a tenant, look up its tenant ID, run the first report and see the Overview. Each step has a button for it. **Hide** puts it away (Settings → Appearance brings it back).

**Where TenantHop opens.** Once there's a report, TenantHop opens on the **Overview**. To open on the tenant list instead, change **Settings → Appearance → Open on**.

> Your computer locks? TenantHop locks too (when an app password is set).

---

## 3. Finding your way around

| Part of the window | What it's for |
|---|---|
| **Top bar** | **To do**, **Tenants**, **Overview**, **Reports**, **Mail check**, **Activity** and **Settings** pages, the **Search or jump to** box (`Ctrl+K`), the theme button, and the lock button if you use an app password. Drag it to move the window. |
| **Tab row** | The first tab shows the page you picked in the top bar (usually **All tenants**). Each tenant you open gets its own tab after it, with that tenant's colour. |
| **Tenant table** | Every saved tenant: domain, admin account, tags, health badges, when you last opened it, and whether it's open now. |
| **Details panel** (right) | The selected tenant at a glance: its health badges and accounts, with buttons to sign in, open a specific admin centre, copy an email or password, edit or delete. **Tenant page** (or click its name) opens everything about it on one page. |
| **Status bar** (bottom) | Messages (with **Undo** after a delete), who you're signed in as, the tenant ID, and **Update now** when a new version is out. |

### A tenant's page

Everything about one tenant is on its page: open it with **Tenant page** in the details panel, by clicking a tenant's name on the Overview, from its right-click menu, or by typing *contoso page* in `Ctrl+K`. It shows:

- Buttons to sign in, open PowerShell, run the report, open the newest report, save the client Summary PDF and edit the tenant.
- Its health badges, and anything to **look at today** (a new Global Admin, forwarding outside).
- **Security checks**: problems first, each with what was found, why it matters, and **Fix…** where TenantHop has a PowerShell job for it. **Details** shows more, and lets you accept a known exception. The ones that are fine are folded away underneath.
- **What changed** since the report before. Pick an earlier report in **Since** to compare with that one instead (since last month, say).
- Its **licences** (with costs, if you added prices). A licence bought as several subscriptions with different renewal dates gets a **Tidy-up plan…** button: it suggests keeping the largest subscription and adding each other one's seats to it a week before that one renews, so they end up on one date. **Copy as text** copies the steps to send to whoever handles the billing. Trials are left out.
- **Secure Score** and its chart, **recommended jobs** (the PowerShell jobs that deal with what the newest report found, worst first, each with what it found; accepted exceptions are left out), other everyday jobs (reset a password, new starter, leaver, hacked account, find an email, inbox rules, mailbox and calendar access), **renewals**, **mailboxes nearly full**, its **accounts** and admin centres, its last few **reports** and its **notes**.

If the newest report is more than 30 days old, the page says so and fades the figures, with a button to run it again. The link at the top goes back to the page you came from.

**Tenant colours.** Each tenant gets a colour and two-letter initials, picked automatically from its name. They appear in the table, on its tabs, beside the address and as a thin line across the top of its page, so you can always see which client you're working in.

---

## 4. Add a tenant

1. Click **Add tenant** (or press `Ctrl+N`).
2. Fill in:
   - **Tenant name**, e.g. *Contoso Ltd*
   - **Main domain**, e.g. *contoso.com* or *contoso.onmicrosoft.com*. Click **Look up** (or just move to the next box) and TenantHop finds the tenant ID from Microsoft's public information. If it says no Microsoft 365 tenant uses that domain, check the spelling.
   - **+ Add domain** (optional) adds the tenant's other domains, one per box; **Remove** takes one away. They show as *+2* beside the main domain in the list, are listed in the details panel, can be searched, and are checked by **Mail check**. If one of them is the *.onmicrosoft.com* domain, the SharePoint admin centre link uses it.
   - **Main account:** a **Name** (optional, e.g. *Global admin*), the **Email**, e.g. *admin@contoso.onmicrosoft.com*, and the **Password**. Click **Show** / **Hide** to see what you typed.
   - **Sign in with:** **Password** (TenantHop types the email and password) or **Passkey or security key** (see below).
   - **Also allow a passkey or security key when Microsoft asks for one** (password accounts, optional). Tick this only if the account sometimes uses a passkey or a security key such as a YubiKey. When it's off, Windows won't ask "which security key?" every time you sign in. Authenticator, app codes and text codes work either way.
   - **+ Add another account** (optional) for more logins to the same tenant: a break-glass account, a shared mailbox login, a second admin. See *Several accounts for one tenant* below.
   - **Tags** (optional), separated by commas, e.g. *Retail, Priority*. They become filter buttons above the table.
   - **Start page** (optional). Leave blank to land on the Microsoft 365 admin centre.
   - **Notes** (optional): anything useful, like who to call or licence details.
3. Click **Add tenant**.

To change one later, select it and click **Edit** at the bottom of the details panel, or right-click it in the table.

The button at the far right of the toolbar, next to **Add tenant**, hides the details panel so the list uses the whole width; click it again to bring the panel back. TenantHop remembers which you chose.

Tenants without a tenant ID (added before version 1.2, or imported) can be looked up all at once: click **Look up N tenant IDs** above the tenant list. It checks each tenant's domain (or its admin email's domain) with Microsoft, saves the IDs it finds, and lists any domain no Microsoft 365 tenant uses. A tenant with no domain whose admin email domain other saved tenants use too (an MSP's own account, say) is skipped, since that domain would find the MSP's tenant rather than the client's: add the client's domain first. To look up particular tenants, select them (Ctrl+click or Shift+click) and click **Look up tenant IDs** in the details panel, or select one and click **Look up** next to Tenant ID.

### List, cards or icons

The three buttons above the tenant list switch how tenants are shown:

- **List**: the table, one tenant per row. Click a column heading to sort.
- **Cards**: a card per tenant with its domain, admin account, tags, health badges, when you last opened it and whether it's open.
- **Icons**: just each tenant's initials and name, so many fit on screen. A dot in the corner means it's open; a star means it's a favourite. Hover for its domain.

In Cards and Icons, the box next to the buttons chooses the order. Everything else works the same in all three: click to select, double-click to sign in, right-click for the menu, Ctrl+click or Shift+click to select several. TenantHop remembers the view you chose.

### PowerShell

Some Microsoft 365 settings can only be changed with PowerShell. **PowerShell…** in a tenant's details panel or page (also in its right-click menu, or type *contoso powershell* in `Ctrl+K`) lists them as jobs.

**Signing in.** For Exchange and Microsoft Graph, TenantHop signs in for PowerShell: it uses the tenant's own isolated tab (signed in with the saved details, as for a report; approve MFA if Microsoft asks), then gives the PowerShell window a short-lived sign-in for that tenant only. PowerShell then doesn't ask you to sign in, and never uses Windows' list of accounts, so it can't end up in another tenant's account. The sign-in lasts about an hour; after that, open the job again from TenantHop. Teams, SharePoint and the compliance centre still sign in in PowerShell, with the admin account filled in and Windows' account list turned off.

Before a job runs, PowerShell checks it's connected to the right organisation (by tenant ID). If it isn't, it signs out of it and stops without changing anything.

**Finding a job.** Type in **Find a job** (for example *forward*, *leaver*, *calendar*) and press `Enter` to pick the first match. **By situation** lists jobs the way requests arrive: someone is starting, someone is leaving, an account was hacked, an email didn't arrive, calendars, mailbox access, tightening security and tidying up accounts. **By type** lists them by the part of Microsoft 365 they change. Your most recently used jobs are always at the top.

The jobs, by type:

| Group | Jobs |
|---|---|
| Calendars | Show who can see a calendar; give someone access; remove someone's access; meeting rooms: show meeting subjects, and bookings from outside the organisation; what everyone sees in each other's calendars |
| Mailboxes | Show who has access; Full Access without adding it to Outlook; shared mailbox: keep sent items in it; auto-expanding archive; SMTP AUTH for one mailbox |
| Organisation | Show the mail settings; organisation customisation; SMTP AUTH for everyone; Focused Inbox for everyone; Reject Direct Send; the audit log; mailbox auditing; security defaults; block old sign-in methods with Conditional Access (report only first); stop users approving apps; who can invite guests; SharePoint and OneDrive sharing |
| Users | Reset a password; hacked account; leaver; new starter; show users who haven't signed in; remove guests who haven't signed in; password never expires for a user; show users whose password never expires |
| Mail | Message trace (did an email arrive?); show inbox rules and forwarding; litigation hold; export a group's members to a spreadsheet |

Pick a job, fill in its boxes and click **Open PowerShell**. A PowerShell window opens and:

1. Connects to the service the job needs, for this tenant. For Exchange Online and Microsoft Graph TenantHop has already signed in (see *Signing in* above), so there's nothing to do. If that sign-in has run out, or for Teams, SharePoint and the compliance centre, sign in and do MFA in Microsoft's own window, with the admin account filled in. TenantHop never gives PowerShell the password. Leave **Copy the password** ticked to have it on the clipboard for 30 seconds, ready to paste.
2. For a job that changes something, shows exactly what it will run and asks **Make this change? (Y/N)**. Nothing changes until you type Y.
3. Shows the result, then stays open and connected, so you can type more commands.

**Jobs with several steps** (hacked account, leaver, new starter) ask about each change on its own, so you can skip any, and carry on if one step fails:

- **Reset a password** sets a strong temporary password, shows it and copies it to send on. Tick whether they must change it, and whether to sign them out everywhere.
- **Hacked account** first stops whoever got in (block sign-in, sign out everywhere, new password), then shows what they may have left behind: inbox rules that forward or delete mail, mailbox forwarding, recent sign-ins and the sign-in methods on the account.
- **Leaver** turns their mailbox into a shared mailbox (it keeps its mail without a licence), gives it to whoever you name, and can set an out-of-office reply, block sign-in, set a password nobody knows, sign them out, hide them from the address book, remove them from groups and remove their licences. Untick what you don't want. A summary is copied for the ticket.
- **New starter** creates the account with a temporary password, offers the licences the tenant has spare, adds them to groups and gives them shared mailboxes. Distribution lists and shared mailboxes wait until the new mailbox exists. A summary with their sign-in name and temporary password is copied, to send on.
- **Message trace** shows the last few days of mail from and/or to an address, and whether each message was delivered, junked, quarantined or failed.
- **Export a group's members** saves a spreadsheet (CSV) in your Downloads folder.

**Organisation customisation.** Microsoft keeps Exchange in some tenants "compacted" until something is changed, and many settings can't be changed until *organisation customisation* is turned on (the error says to run Enable-OrganizationCustomization). Every job that connects to Exchange checks this first. If it's off and the job changes something (or you're typing commands yourself), it asks whether to turn it on; it's a one-off per tenant. Microsoft can take a few minutes to apply it, so if a change still fails straight after, wait and run the job again. Jobs that only look carry on without it.

**Running a job for several tenants.** Jobs that need nothing typed in (most Organisation jobs, the unused accounts and guests jobs, calendar sharing for everyone) have **Also run it for other tenants** under their boxes. Tick tenants, or click a tag to tick all its tenants, and click **Open PowerShell for N tenants**. One window goes through them in turn: for each it asks whether to go ahead (so you can skip one), is signed in to with that tenant's main admin account (by TenantHop, before the window opens, for Exchange and Graph), does the job, asking before any change, and signs out. At the end it lists what it went through and copies the list for the ticket.

**Type commands yourself** opens a window connected to the services you tick: Exchange Online, Microsoft Graph, Teams, Security & Compliance and SharePoint Online. For Graph, list the permissions you need (read ones to look, e.g. *User.Read.All*; write ones to change, e.g. *User.ReadWrite.All*).

- **Several accounts:** choose which one in **Sign in as**.
- **Partner (MSP) accounts:** if you sign in to clients with your own organisation's account (through GDAP), tick **This is a partner (MSP) account**. TenantHop ticks it for you when the account's domain isn't one of the tenant's. Exchange then connects to the client rather than your own organisation.
- **Missing modules:** the first time, PowerShell may say a module (ExchangeOnlineManagement, Microsoft.Graph, MicrosoftTeams...) isn't installed and offer to install it for your Windows user. Type Y.
- **Copy script** copies the same script, to paste into a PowerShell window yourself. It contains no password.
- Each window keeps its sign-in to itself (Microsoft Graph isn't saved to disk), so windows for different tenants don't mix. Closing the window ends it.
- TenantHop uses PowerShell 7 if it's installed, otherwise Windows PowerShell.

### Working with several tenants

**Delete** in the details panel asks first, then moves the tenant to the recycle bin, where it can be restored for 30 days.

To delete several at once, **Ctrl+click** tenants in the list to add or remove them one at a time, or click one and **Shift+click** another to select everything between. The details panel then lists them with **Delete N tenants** (after a confirmation) and **Clear selection**. Right-clicking one of them and choosing **Delete N tenants** does the same. **Undo** in the message that follows restores them all.

The same panel has **Tags…** to add tags to all the selected tenants at once (type them, separated by commas) or remove tags from them (tick the ones to take off; each shows how many of the selected tenants have it). A tag typed in a different case uses the spelling you already have, so *retail* joins *Retail*. It also has **Look up tenant IDs** for the selected tenants.

### Several accounts for one tenant

A tenant can have up to 10 accounts, for example the global admin, a break-glass account and a shared mailbox login.

- The first account is the **main account**. It's used for reports, and when you open a tenant without choosing. **Make main** moves another account to the top; **Remove** deletes one.
- Signing in to a tenant with several accounts asks which one to use (press `1`, `2`, `3`... or click). If one of its accounts is already open, TenantHop switches to that tab instead. To open another account alongside, use its **Sign in** button in the details panel, or right-click the tenant and choose **Sign in as**.
- **Each account gets its own private tab**, so the global admin and a shared mailbox can be open side by side without seeing each other's sign-in. The tab and address bar show which account it is.
- The toolbar's copy buttons and **Sign in again** use the account of the tab you're in.
- An encrypted export keeps every account. A CSV export only has each tenant's main account.

### Passkey accounts

Choose **Sign in with: Passkey or security key** for an account that signs in with Windows Hello (face, fingerprint or PIN), a passkey on a phone, or a security key.

- TenantHop types the email only. It never types a password for these accounts, even if one is saved (a saved password is kept for copying).
- The **Signing in** screen says what to do: choose the passkey when Windows asks. If Microsoft shows a password box instead, TenantHop presses its "face, fingerprint, PIN or security key" link for you; if that doesn't appear, choose **Other ways to sign in** and pick it.
- For a passkey on your phone, Windows shows a QR code: scan it with that phone.

### Password age

Each account in the details panel shows when its password was saved, e.g. *Password saved 40 days ago*. Accounts added before version 1.5 say *at least* that long, because TenantHop didn't keep track before. Once a password is older than the limit in **Settings → Security → Flag saved passwords older than** (90 days to start with), it shows as a badge and the details panel says it's time to change it. Passkey accounts are never flagged.

---

## 5. Sign in to a tenant

1. **Double-click** the tenant in the table, select it and click **Sign in**, or press `Ctrl+K`, type part of its name and press `Enter`.
2. A new tab opens showing **Signing in to …**. TenantHop tells Microsoft which admin account is signing in, so Microsoft skips its email screen, and TenantHop types the password behind the scenes. The page appears by itself when it's your turn. If you'd rather watch, click **Show the page now**.
3. **Do the 2FA step yourself**, whichever way that account uses:
   - **Authenticator app notification:** approve it on your phone (type the number shown if asked).
   - **Authenticator app code:** type the 6-digit code into the page.
   - **Text message:** type the code you receive.
4. You land in the admin centre. Do your work.

While a tab waits on the sign-in page, a bar under the toolbar says so, and the table's **Status** column shows **Waiting for 2FA**. If something goes wrong, the page appears straight away so you can see Microsoft's message.

**Password changed?** If Microsoft says the saved password is wrong, TenantHop stops typing it (so the account can't be locked out by retries) and asks whether it was changed. Type the new password and click **Save and sign in again**: it's saved for that account and the tab signs in from the start. **Not now** leaves the page as it is.

**Stay signed in?** TenantHop answers "No" for you. There's no point, because the tab's session is thrown away when you close it.

### Straight into a specific admin centre

- In the details panel, click one of the **Open in** buttons: Exchange, Entra, Intune, Defender, Purview, Teams, SharePoint or Azure.
- Or right-click the tenant in the table and choose **Open in**.
- Or press `Ctrl+K` and type the tenant then the admin centre, e.g. **contoso exchange**, and press `Enter`.

If you aren't signed in to that tenant yet, TenantHop signs you in and lands you there. If you are, it opens in an extra tab for the same tenant, already signed in.

### Several tenants at once

Each tenant opens in its own tab, completely separate from the others. Switch with the tabs, `Ctrl+Tab`, or `Ctrl+2` to `Ctrl+9` (`Ctrl+1` is the first tab, **All tenants**). Opening a tenant that is already open just switches to its tab.

### Links that open a new window

Some admin pages open others in a new window. In TenantHop these open as an extra tab for the **same** tenant, labelled with the admin centre it shows (e.g. *Contoso Ltd Exchange*), so you stay signed in as the right tenant.

### Closing a tab

Click the **×** on the tab (or `Ctrl+W`, or middle-click the tab). When a tenant's last tab closes, its cookies and sign-in are wiped straight away. The next time you open that tenant it starts completely fresh, and it can never get mixed up with another tenant.

### Tabs you forget about

TenantHop closes a tenant's tabs (and clears its sign-in) once none of them has been used for **4 hours**. Change this, or turn it off, in **Settings → Security → Close tenant tabs left unused for**. The status bar tells you when it has closed one.

### Shared page files

Microsoft's admin centres download the same page code (scripts, styles, fonts and images from Microsoft's content servers) for every tenant. With **Settings → Security → Share Microsoft's page files between tenants** ticked, TenantHop keeps one copy of it, encrypted with your vault's key, and every tenant's tab loads from there, so admin centres open faster after the first time.

- It's **off** unless you turn it on.
- Each tenant still has its own memory-only session and signs in with its own saved details. Sign-in and anything about a tenant (users, mail, settings) always come straight from Microsoft and are never kept.
- Only files Microsoft marks as public and unchanging for at least a day are kept, until the date Microsoft gives. Up to 4 GB is kept; the least recently used files go first. **Clear** empties it.
- Before each release it's checked against Microsoft's real sign-in page: three tabs opened and closed in turn, with and without it.
- If a Microsoft page ever misbehaves, untick it.

### The toolbar

| Button | What it does |
|---|---|
| ‹ › | Back and forward |
| ⟳ | Reload (`F5`) |
| ⌂ | Go back to the tenant's start page |
| 110% | Only shows when zoomed in or out. Click it to go back to 100%. |
| Admin centres | Opens another admin centre for **this** tenant, in an extra tab. You're already signed in. |
| Sign in again | Signs this tenant out completely and back in with the saved login. Use it if Microsoft signs you out, or something gets stuck. You do the 2FA again. |
| ✉ / key | Copy the admin email / password. The password is cleared from the clipboard after 30 seconds. |
| Notes | Shows that tenant's notes beside the page. Click **Keep open** in the notes to open them by themselves whenever that tenant's tab is in front |
| ⛶ | Full screen (`F11`) |

### Find on a page and zoom

- `Ctrl+F` opens a find bar above the page. Type to search, `Enter` for the next match, `Shift+Enter` for the previous one, `Esc` to close.
- `Ctrl` `+` / `Ctrl` `-` zoom in and out, `Ctrl` `0` goes back to 100%. `Ctrl` + mouse wheel works too. Each tab keeps its own zoom.

Right-click inside a page for cut, copy, paste, back and reload.

---

## 6. Find tenants quickly

- **Search box above the table** matches the name, domain, email, tags, notes and tenant ID. Several words narrow it down. `↑` `↓` move the selection and `Enter` signs in.
- **Tag buttons** next to it show only tenants with that tag. **All** shows everything again.
- **Click a column heading** to sort by it; click again to reverse.
- **Favourites:** click the ☆ at the start of a row (or on a card). Favourites (★) get their own **Favourites** section at the top of the list, in every view, with everything else under **Other tenants**.
- **`Ctrl+K`** opens **Search or jump to** from anywhere, even inside a tenant page. Type a tenant, a tenant plus an admin centre, or a command such as *add tenant* or *theme dark*. Type a page or a part of one to go straight there, under **Go to**: *billing*, *renewals*, *coming up*, *mailboxes full*, *licence prices*, *backups*, *weekly reports*, *logo*, *text size*, *to do* and so on. With nothing typed it lists your open tabs and recent tenants.
- **Find a person:** type 3 or more letters of someone's name or mailbox in `Ctrl+K`. **People in the latest reports** lists matches from each tenant's newest report. Pick one and the tenant opens at their **Entra** user page. Shared and room mailboxes and contacts open the **Exchange** admin centre's mailbox or contact list instead, with the address copied so you can paste it into its search box.

### Health badges

The **Health** column and the details panel show short badges, worst first:

| Badge | What it means |
|---|---|
| **Same tenant ID as another** | Two saved tenants have the same tenant ID, so one of them is wrong (often a lookup made by an MSP's own email). Fix the domain and tenant ID in **Edit**. |
| **Licence expired** | A paid licence is expired or suspended. |
| **Licence lapsing** | A paid licence wasn't renewed and is in Microsoft's grace period: it still works, but not for long. |
| **2 mail domains to fix** | The report's mail checks found SPF, DKIM, DMARC or MX problems. |
| **Score 36%** | Microsoft Secure Score. Red under 40%, amber under 60%. |
| **Trial ends 13 Dec** | A trial ends within 30 days. |
| **Renews 27 Dec** | A paid licence renews or ends within 30 days. |
| **Password 140 days old** | A saved password is older than the limit in Settings. |
| **Report 45 days old** | The newest report is over 30 days old, so the other badges may be out of date. |

All but the password badge come from the tenant's newest report, so run a report to get them. Reports made before 1.5 only give the report age. In the details panel, click a badge to open the report at that part.

---

## 7. To do

**To do** is the first page in the top bar, and where TenantHop opens once there's a report (change that in **Settings → Appearance**). It lists everything that needs action across every tenant in one place, from each tenant's newest report, worst first:

- **Do now**: changes that are often a sign of a broken-into account, security checks that need fixing, expired licences, and cards, app secrets and domains that run out within a week or have already run out.
- **Soon**: security checks that could be better, licences not renewed, trials ending within 2 weeks, subscriptions set not to renew within 30 days, unused seats to lower before a renewal, and mailboxes 95% full or more.
- **When you have time**: reports over 30 days old and tenants with no report (one line each, with **Run reports…**), and saved passwords older than the limit in Settings.

Each line says which tenant (click its name for its page), what was found and why it matters, with one button to deal with it: **Fix…** or **Details…** for a security check, **Open report** at the right part, **Run reports…** or **Edit…**. Then:

- **Done** hides it. If a newer report still finds it, it comes back.
- **Not now** hides it for a week.
- **Ignore** hides it for good. For a security check it's **Accept…** instead, which accepts it as a known exception, the same as on the Overview.

**Hidden** at the bottom lists what you've hidden, with **Undo**. **Filter** narrows the list to a tenant or a word. The number on **To do** in the top bar counts what's in Do now and Soon. What you mark is kept in backups and full exports.

---

## 8. Overview

The **Overview** page puts every tenant side by side, from its newest report.

**Today**, at the top, counts what needs doing now across every tenant: changes to check, tenants with something to fix, things coming up, renewals or trials this week, reports more than 30 days old and tenants with no report. Click one to go to it. For old and missing reports it lists those tenants, so you can tick the ones to run.

**Look at these today** appears at the top when a newest report found a change that is often a sign of a broken-into account: a new Global, Exchange, Security, User or Privileged Role Administrator, or a mailbox that started forwarding mail outside the organisation. The tenant also gets a red badge in the tenant list. Check the change was meant.

The rest is in tabs:

| Tab | What it shows |
|---|---|
| **Security** | 17 checks for each tenant, grouped: *Sign-in* (MFA required, admins have MFA, old sign-in methods blocked), *Accounts* (2 to 4 Global Administrators, admin accounts not used for email, unused accounts, unused guests, who can approve apps, who can invite guests), *Mail* (SMTP AUTH off, SPF/DKIM/DMARC, DMARC enforced, no forwarding outside), *Logging* (mailbox auditing, the audit log) and *Other* (licences on blocked users, Secure Score 60% or more). Above the table: how many tenants have something to fix, how many problems can be fixed from TenantHop, and how many were fixed since reports 3 or more weeks before. |
| **Licences** | Paid licences nobody is assigned to, and licences on blocked users, for every tenant. Click **Add licence prices…** to type what each costs you, a month or a year (for annual subscriptions paid up front), and it adds up the money spent on them each month and year. Free licences and nonprofit grants are listed, greyed out, but not added up; in the same window, untick **Count** to do the same for any other licence, or tick it for one you do pay for. |
| **Changes** | Each tenant's changes since its report before. |
| **Renewals and billing** | Three parts. **Coming up** comes first (below). **Renewals**: paid licences and trials that renew or end in the next 4 months, and licences that have expired or not been renewed, across every tenant, soonest first. **Renews** and **Ends** mean auto-renew is on or off, read from Microsoft's billing; **Renews or ends** means billing couldn't be read for that tenant. **Billed to** shows who pays and the card's last 4 digits. For an expired licence, the date is when Microsoft turns it off or deletes it. Ones whose date has passed in the last 3 months are folded away underneath, under **Past renewals**; the tenant page's Renewals and billing section does the same. **Billing**: every tenant: who its licences are billed to, the card on file (last 4 digits) and any subscription with auto-renew off. A tenant whose newest report is older than 2.3.0 says **Run a new report**; one where billing couldn't be read says why (bought through a supplier, the admin has no billing role, or an older billing account). **Export to Excel** asks which of the three lists to save. **Coming up**: dated things to deal with before they bite, from each tenant's newest report: a **card** on file that expires before the next renewal it pays for (shown from 90 days before), an **app secret or certificate** running out within 30 days (scanners, accounts software, backup tools and other apps that sign in to Microsoft 365 stop working when it does), a **domain name** to renew with its registrar within 60 days (its email and website stop if it lapses), and **unused seats** on a subscription renewing in the next 2 weeks, with what they cost if you've added prices (most subscriptions can only be lowered at renewal). Where Microsoft's billing can be read, it checks whether the subscription has already been lowered for renewal: if so it shows in green as done (and isn't counted), and if only partly, how many more to lower. Run a new report after lowering one to see it. The tenant page has all three in its **Renewals and billing** section. |
| **Mailboxes** | Mailboxes 80% full or more, across every tenant. |

In the **Security** tab, green is fine, amber could be better, red needs fixing, a hollow circle means the report couldn't tell (no permission, for example), an empty cell means the check doesn't apply to that tenant (its licences don't include what it needs, such as Entra ID P1 for sign-in times; it appears once a report finds the licence) and a circle with a line is an accepted exception. Tick **Only tenants with something to look at** to hide the rest. Click any result for the details:

- **Fix with PowerShell…** (on ringed results) opens the PowerShell job that fixes it, with the boxes filled in.
- **Fix for all N…** appears when other tenants have the same problem and the job can run for several tenants. One PowerShell window goes through them in turn (see *Running a job for several tenants*).
- **Accept this…** marks a known exception, with the reason (a scanner that needs SMTP AUTH, say). It then shows as accepted instead of a problem, here and in both PDFs, until you click **Take back acceptance**.

Tenants without a report that has these checks are listed underneath, with a button to run them. A tenant whose newest report is more than 30 days old is faded, and its **Report** column says how old it is: click it to run the report again. Hover over a column heading or a result to see why that check matters; the details window says so too.

**Export to Excel…** saves the tab you're on as a CSV file that opens in Excel.

**Save as PDF…** at the top saves an A4 landscape PDF to share inside the business (with your boss, say): the headline numbers (including what unused licences cost, if you added prices), anything to look at today, the most common problems, every client's results, what was fixed or is new since earlier reports, a list per client of what needs changing (with the TenantHop job that does it), licences, renewals in the next 60 days, nearly full mailboxes, accepted exceptions, and which clients have no report or one older than 30 days.

### Weekly reports

**Settings → Reports → Weekly reports** picks a day. From that day, every tenant without a report that week is due:

- **Remind me** shows a bar on the Tenants and Overview pages with **Run them** (and **Tomorrow** to put it off for a day).
- **Run them when TenantHop is open** starts them by itself, once a day, while TenantHop is open. A tenant that needs you to sign in or do MFA waits for you, as with any report.

Each report compares itself with the one before, so the Overview's **What changed** becomes a weekly summary.

**Save PDFs after weekly reports…** picks a folder. After each weekly run, a dated folder there gets the client security overview and every client's summary PDF, ready to send.

### Secure Score over time

The report's Secure Score section has a chart of the last 90 days (Microsoft keeps the daily history). The details panel shows a small version, built from the tenant's reports.

### A summary for the client

**Summary PDF…** (on the Reports page and in the details panel) saves a short A4 PDF in plain words: the Secure Score and its chart, each security check with what it means, licences that could be saved and what changed. It leaves out admin detail, so it can go straight to the client. It needs a report made with 1.8.0 or later. Accepted exceptions show as *Agreed exception*, with the reason.

### Monthly summaries for clients

**Monthly summaries…** on the Overview saves a summary PDF for every client into a folder you choose, one file each, named with the month. Each covers:

- what changed over the month (compared with the report about a month before),
- the Secure Score and security checks in plain words,
- licences, with what they cost a month if you've added prices, and what removing the spare ones would save,
- **For you to decide**: licences paid for but not used, subscriptions set not to renew, and checks that need fixing,
- **Coming up**: a card expiring before a renewal, a domain name to renew, an app that needs a new sign-in key.

In the first 10 days of each month the Overview reminds you, until they're made or you click **Not this month**. Run reports first so they use this month's figures.

**Settings → Your company** adds your company name ("Prepared by…") and logo (PNG or JPEG, up to 300 KB) to the client summary, and your name to the overview PDF.

## 9. Reports

A report is a snapshot of one tenant: users, admins and their MFA methods, licences and when they renew, Microsoft Secure Score, groups, mailboxes, devices and mail settings. **What changed** covers everything the report reads: people, admins, licences and subscriptions, groups, devices (and Intune), Conditional Access, security settings, the security checks and Secure Score, mailboxes and their settings (forwarding, access, protocols, holds, addresses), contacts, phones, mail flow rules and connectors, DKIM, Exchange settings and mail DNS. It leaves out numbers that change by themselves (sign-in times, mailbox sizes, recent mail), and parts a report couldn't read aren't counted as removed. A report can only compare with what the one before it kept, so the full list starts from the second report after updating to 2.1.4. At the top it shows **what changed since the tenant's last report** and a list of **things to check** (admins without MFA, mailboxes forwarding mail, DKIM turned off, trials ending, spare licences and so on).

**To run one:** right-click a tenant and choose **Run report**, or select it and click **Run report** in the details panel. You can also type the tenant name and *report* in `Ctrl+K`.

- If the tenant isn't open, TenantHop opens it and signs in as usual. Finish MFA if asked and the report carries on by itself.
- **The first time for each tenant**, Microsoft shows a permissions screen for *Microsoft Graph Command Line Tools* (Microsoft's own app, the same one its PowerShell modules use). Tick **Consent on behalf of your organization** and click **Accept**. That's needed once per tenant; afterwards it doesn't appear again. The app then shows under *Enterprise applications* in that tenant. Nothing has to be registered or set up.
  - Version 1.3.1 added Secure Score, which needs one more read permission, so tenants you reported on with 1.3.0 show the screen once more.
- Progress shows in the details panel, on the **Reports** page and in the status bar. **Cancel** stops it.
- When it's done the report opens in its own window. Click the tabs along the top, click a column heading to sort, and type in **Filter** to narrow a long table.
- In the report window, right-click for **Save a copy** (an `.html` file you can email or open in any browser), **Save as PDF** (every tab, in light colours, ready to send to a client) or **Print**. `Ctrl+S`, `Ctrl+Shift+S` and `Ctrl+P` do the same.

### Making sure it's the right tenant

A report only keeps going if Microsoft signed in to the tenant you asked for:

- If the tenant has a **tenant ID** saved, the organisation signed in to must have that ID.
- If not, one of its saved **domains** must belong to that organisation. When it does, the report saves the tenant ID, so later reports check it directly.
- If neither matches, the report stops with *Microsoft signed in to a different organisation*, naming the one it got. This happens when the admin account belongs to another organisation (an MSP's own account, say) and the tenant has no tenant ID or a wrong domain saved. Fix the domain or admin account with **Edit**, or use **Look up** to save the tenant ID.

With no tenant ID and no domain saved, and an admin email domain that other saved tenants use too, the report doesn't start: it can't tell which organisation to read. Otherwise, with no tenant ID and no domain saved there's nothing to compare with, so the report runs; its **Company** section shows the organisation's name and tenant ID so you can check. **Look up N tenant IDs** above the tenant list fills them in.

**Secure Score** in the report is that tenant's own, the newest Microsoft has worked out. Microsoft updates it once a day, so something you fixed today shows in tomorrow's score. The report shows the date it's from, and the points to two decimals as the Defender portal does.

### Several tenants at once

**Run reports…** shows, for each tenant, how its report will sign in, so you know whether to stay nearby: *Signed in* (a tab is open, it starts straight away), *Password saved, MFA likely* (TenantHop types the password; approve MFA if asked), *Passkey: needs you*, *No password: needs you*, *Failed last time* (hover for why) or *No admin account* (can't run). Underneath it adds up how many will need you. The weekly reports reminder says the same.

**Fix buttons in the report.** In a report opened from TenantHop, problems in the **Security baseline** section have **Fix with PowerShell…**, which opens the job in TenantHop with the boxes filled in. They don't appear in a saved or printed copy.

On the **Reports** page, click **Run for several tenants**, tick the tenants (or click a tag to tick all of its tenants) and click **Run reports**. Up to 3 run at the same time; the rest wait their turn. Sign-ins still happen one tenant at a time, so you're never asked for two MFA codes at once: if one needs you, TenantHop opens it and waits, while reports already signed in keep going. When you run several, none opens by itself: they appear on the Reports page as each finishes. A report you run on its own opens when it's ready. Reports started from the right-click menu join the same queue.

### The Reports page

- Lists every saved report, newest first, with **Open**, **Save a copy**, **PDF** and **Delete**.
- **Changes** shows how many things changed since that tenant's previous report; click it to open the report at the list.
- **Search** at the top filters by tenant name. Type 3 or more letters of a person's name or an email address to also see **People and mailboxes**: who matches in each tenant's newest report, for when you're not sure which client someone is with. Reports made before 1.3.1 can't be searched; run them again.
- The details panel on the All tenants page shows when the tenant's last report was made, and the newest three.
- To stop reports piling up, choose **Settings → Reports → Keep the newest 5/10/20/50 reports of each tenant**. Older ones are deleted when a new one is saved.
- **Settings → Reports → Desktop notifications** lets Windows tell you when TenantHop is in the background and a batch of reports or the weekly reports finish. A report that finds something to look at today (a new Global Admin, forwarding outside) always tells you, unless this is turned off.

Good to know:

- Reports only **read** from the tenant; nothing is changed.
- Use a **Global Administrator** (or Global Reader) account. Some parts need more than a basic admin role.
- Parts that the tenant doesn't have are explained in the report instead of left blank: sign-in times and MFA methods for everyone need **Microsoft Entra ID P1** (without it, MFA is shown for admins only), Intune devices need Intune, and so on.
- Saved reports are **encrypted** with the same key as your logins, in a `reports` folder in the data folder. A saved copy is a normal web page, so keep it somewhere safe; it lists the tenant's users.
- Large tenants take longer, mostly for mailbox sizes. Group member counts are read 20 at a time, and up to 5,000 groups are counted.

### Billing: who pays and auto-renew

Reports also read Microsoft's billing, where Microsoft shares it: the billing profile, who it's billed to, the cards on file (type, last 4 digits and expiry, never the full number) and whether each subscription renews by itself. It's in three places: the report's own **Billing** tab; the **Billing** section on the tenant page (who's billed, the card, and anything set not to renew, with **Open in the report**); and the Overview's **Billing** tab, with every tenant in one list. Reports made before 2.3.0 don't have billing: those say **Run a new report**. The Overview's **Renewals** tab also shows who's billed for each renewal. **What changed** notes when auto-renew is turned off or the card changes.

Microsoft only shares billing when:

- the tenant buys from Microsoft directly on the newer billing account (Microsoft Customer Agreement). Licences bought through a supplier are billed by the supplier, who also sets auto-renew; tenants on the older billing account (Microsoft Online Services Program) don't share it either.
- the admin account has a billing role on that billing account. If it doesn't, the report says so: in the admin centre go to **Billing → Billing accounts**, open the account and give it **Billing account reader** (or higher) under **Roles**.

Billing never asks you to sign in again: if Microsoft wants you to, it's left out of that report and the rest carries on. It doesn't make a report count as incomplete.


### App secrets, certificates and domain names

- The report's **Admins** tab lists every app that signs in to Microsoft 365 with a secret or certificate (scanners, accounts software, backup tools), and single sign-on apps' certificates, with when each runs out. One running out within 30 days, or that ran out recently, is in **Things to check**. To renew one: Entra admin centre, App registrations, the app, Certificates & secrets; then put the new one into the app.
- Each of the tenant's own domain names is looked up in the public domain registries (no sign-in needed), and the Overview tab of the report shows when it has to be renewed, and with which registrar. One within 60 days is in **Things to check**.

### Old reports get the newer checks

Each report keeps what Microsoft sent it, encrypted alongside the report. When TenantHop updates, it rebuilds older reports from that saved data in the background, oldest first, so they get the newer checks and layout without signing in to the tenant again. Anything a newer version reads that wasn't read at the time is marked *Added to TenantHop after this report was made*. Reports made before 2.2.0 didn't keep this data, so they stay as they are.

---

## 10. Mail check

**Mail check** (top bar) checks a domain's mail records in public DNS, the same checks as the Test-MailAuth script:

- **MX:** where mail is delivered, and whether that's Microsoft 365.
- **SPF:** that there's exactly one record, that it includes Microsoft 365 when mail goes to Microsoft 365, how it ends (`-all`, `~all`), and how many of the **10 DNS lookups** it uses, with a breakdown per include. Going over 10 makes SPF fail.
- **DMARC:** that there's one record, its policy, and whether it has a reporting address.
- **DKIM:** the two Microsoft 365 records (`selector1._domainkey` and `selector2._domainkey`).

Each domain is marked **All good**, **Changes recommended**, **Must fix** or **Couldn't check**, followed by a numbered list of **what to change, in order**:

- **Must fix:** mail is failing or at risk now (no SPF or DMARC, SPF over 10 lookups, DKIM missing or off).
- **Recommended:** nothing is failing yet, but it should be changed (SPF ending ?all, DMARC without a reporting address, DMARC still in monitor-only mode).
- **Note:** nothing to change, just good to know.

Each point says what's wrong, then exactly what to do. A DNS record to add or change is laid out the way DNS hosts ask for it: **Type**, **Name** and **Value**, each name and value with its own **Copy**. The name is the short one (*\_dmarc*, *selector1.\_domainkey*), which is what most DNS hosts want, because they add the domain on the end themselves; the full name is underneath for hosts that ask for it.

Anything done in an admin centre, such as creating the DKIM keys or turning DKIM signing on, comes as numbered steps saying where to click. When the domain belongs to one of your tenants, **Open DKIM settings for *tenant*** opens the right page in that tenant, already signed in. DMARC is tightened in two steps: first add a reporting address, then, once the reports show your real mail passing, move to p=quarantine. **Current records** shows what's in DNS now. **Copy all changes** copies the whole list as text for an email or ticket.

- Type one or more domains (or email addresses) and click **Check**.
- Or pick a **tenant** in the first dropdown and a **domain** in the second (or **All domains**) and click **Check**. Right-clicking a tenant and choosing **Check mail domains** checks all of its domains.
- A tenant's domains are its main domain and other domains, plus any more found in its newest report (marked *from report*). *.onmicrosoft.com* domains are left out, as Microsoft looks after their mail records. A report also tells TenantHop the exact DKIM values Microsoft 365 expects and whether DKIM signing is on; without one, DKIM values to add point you to the Defender portal.
- **Couldn't check** means the DNS lookups failed. TenantHop never reports a missing record when it simply couldn't look it up, so don't act on that result; check the internet connection and try again. Lookups go to Cloudflare and Google's public DNS first, then the computer's own DNS if those are blocked.
- Nothing is changed, and no sign-in is needed.

Every **report** also runs these checks for all of the tenant's mail domains (Mail settings tab), and any domain that needs fixing appears in **Things to check**.

---

## 11. Activity

The **Activity** page shows which tenants you opened and for how long: time runs from opening a tenant until its last tab closes.

- **Time per tenant** adds it up for the last 7, 30 or 90 days.
- **Sessions** lists each one with when it was opened and closed. **Still open** means it's open now; **Unknown** means TenantHop was closed unexpectedly (crash or power cut), so the end time wasn't recorded.
- **PowerShell jobs** you ran from TenantHop appear here too, with what each one did: what was changed, what was already right and skipped, and what didn't work. Click a job to see each step. This works with the PowerShell window closed; it shows within 20 seconds of the job finishing.
- **Export CSV** saves the last year as a spreadsheet, handy for timesheets or billing.
- **Clear history** deletes it all. Your tenants aren't affected.

The history is kept for a year, encrypted with your logins, and never sent anywhere.

---

## 12. Delete and restore

- Select a tenant and click **Delete** in the details panel, or right-click it and choose **Delete**. It isn't asked about first: the status bar offers **Undo** for 12 seconds instead. Deleting several selected tenants still asks, and offers **Undo** too.
- Removing a tag from several tenants also offers **Undo**.
- Deleted tenants go to the **Recycle bin** (the link next to **Add tenant**) for **30 days**, then they are removed for good.
- In the recycle bin you can **Restore** a tenant, **Delete forever**, or **Empty recycle bin**.

---

## 13. Backups

TenantHop backs itself up automatically:

- once straight after you first set it up, then
- **once a week** (it checks when it starts and every hour while open),
- keeping the **6 newest** (about 6 weeks).

Backups are saved in a folder called **TenantHop Backups** next to where TenantHop is installed. On Windows that's normally:

```
C:\Users\<you>\AppData\Local\Programs\TenantHop Backups
```

They sit beside the app folder, not inside it, because updates replace the app folder and would otherwise delete them. If that folder can't be written to, TenantHop uses a `Backups` folder in its data folder instead.

Each backup has everything: tenants and their logins (including the bin), accepted checks, Activity and settings. Every saved report is copied into a **reports** folder beside the backups, and a report stays there even after it's deleted in TenantHop, so it can be brought back.

In **Settings → Backups** you can **Back up now**, **Open folder** and **Change folder**. For each backup:

- **Bring back…** shows what the backup has that's missing here (tenants, accepted checks, Activity, reports) and adds back what you tick, without replacing anything here. Settings can be put back as they were too. A backup of how things are now is made first. Use this when something was deleted by accident, or on purpose.
- **Restore all** puts the tenants and logins back exactly as they were in that backup, replacing what's here.

**Also copy to…** picks a second folder, such as OneDrive or a network share. Every backup, and the reports, are copied there too, so deleting the backup folder doesn't lose them. **Stop copying** turns it off.

Backups are encrypted exactly like your live data, which means **they can only be opened on the same computer and user account**. To move to another computer or reinstall Windows, use **Export everything** (below).

---

## 14. Import and export

In **Settings → Import and export**:

- **Export everything:** first tick what to include (everything is ticked), then choose a password (at least 8 characters). It saves one `.tenanthop` file with, when all are ticked, all of TenantHop:
  - every tenant and all its logins, tags, notes and domains, including tenants in the bin
  - checks accepted for each tenant, with the reasons
  - Activity, including what PowerShell jobs did
  - every saved report, with what Microsoft sent it (so it can still be brought up to date by newer versions) and what changed
  - settings: licence prices and periods, licences left out, currency, your company name and logo, weekly reports, how long to keep reports, auto-lock, closing unused tabs, password age, notifications, shared page files, theme, and the backup and weekly PDF folders (used again only if that folder exists on the new computer)
  - small choices such as the Overview tab you were on

  The window's size and position aren't included, as the new screen may be different. The shared page files aren't either; they fill up again on their own. The file can be large if you keep many reports; TenantHop says how big when it's saved.
- **Export tenants only (encrypted):** the tenants and their logins only, in a password-protected file. For moving tenants into another TenantHop.
- **Export tenants as a spreadsheet (CSV):** the tenants **including passwords, in plain readable text**. TenantHop warns you first. Delete the file when you're done with it.
- **Import:** accepts either kind of `.tenanthop` export (it asks for that file's password) or a CSV spreadsheet. Importing **Export everything** checks the whole file first, so a wrong password or a damaged or half-copied file changes nothing; a backup is made before anything is added. It only ever adds: a tenant already here (same Microsoft tenant ID, or same name and email) is kept as it is and only gets accepted checks it doesn't have; its reports are added to it; a setting you've already changed here stays. Importing the same file twice adds nothing the second time. For CSV, the first row must be column names. TenantHop understands common ones: `name`/`tenant`/`client`, `email`/`username`/`login`, `password`, `domain`, `tenantid`, `tags`/`group`, `notes`. Tenants already saved (same name and email) are skipped, so importing the same file twice won't create duplicates. A tenant saved with a name but no login gets the login from a row with the same name, rather than a second copy; anything already filled in on it stays.
- **From Bitwarden:** in Bitwarden, choose **Export vault** with the file format **.json** or **.csv** (not the encrypted kind), then import that file here. Each login becomes a tenant: its name, username, password, notes and favourite come across, and its folder becomes a tag. Secure notes, cards and identities are left out. The export holds your whole vault, so either export as .csv and delete the rows that aren't tenants in Excel first, or delete the extras in TenantHop afterwards (Shift+click selects several). Authenticator (TOTP) keys aren't imported. Delete the export file when you're done: it has every password in plain text.

---

## 15. Moving to a new computer

The same steps work for reinstalling Windows.

1. On the old computer (or before reinstalling): **Settings → Export everything**, choose a password, save the file somewhere safe that isn't on the computer (USB stick, OneDrive).
2. Install TenantHop on the new computer and set it up.
3. **Settings → Import**, choose the file, enter its password.

Everything is back as it was: tenants, logins, reports, Activity, accepted checks and settings.

---

## 16. Updates

TenantHop checks GitHub for a new version when it starts and twice a day. When there is one, the status bar says so with an **Update now** button. Click it: a progress bar shows the download, then TenantHop closes, installs the update and reopens, showing what's changed. The download is checked against the fingerprint GitHub publishes for it before anything is installed. Open tenant tabs close (their sign-ins are cleared); your tenants and settings are kept. On Linux with the `.deb`, the button says **Download** instead and opens the release page, because installing a `.deb` needs `sudo`.

**Settings → Updates** has **Check now**, **What's new**, and the switch to turn automatic checks off. When a new version is found, **Update now** appears there too, next to **Check now**.

If a check says it couldn't reach GitHub while you're online, GitHub was probably limiting checks from your internet connection (its API allows 60 an hour, shared with everything else on your network). From 1.5.6, TenantHop reads a small file attached to each release instead, which isn't limited.

---

## 17. Look and feel

Click the theme button in the top bar to switch between **Match system**, **Light** and **Dark**, or choose in **Settings → Appearance**.

**Settings → Appearance → Text size** makes everything in TenantHop, and the reports it opens, **Larger** or **Largest**. Microsoft's pages in tenant tabs keep their own size (Ctrl and + or − zooms those).

---

## 18. Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl+K` | Search or jump to: tenants, pages, settings, admin centres and commands (works inside tenant pages too) |
| `Ctrl+F` | Find on the page (on the All tenants page: search the table) |
| `↑` `↓` then `Enter` | Pick and open from the table search or `Ctrl+K` |
| `Ctrl+N` | Add a tenant |
| `Ctrl+1` | All tenants |
| `Ctrl+2` to `Ctrl+8` | Tenant tabs in order; `Ctrl+9` is the last tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+W` | Close the current tab |
| `Ctrl` `+` / `-` / `0` | Zoom in / out / back to 100% |
| `F5` or `Ctrl+R` | Reload the page |
| `Alt+←` | Back |
| `F11` | Full screen on / off |
| `Esc` | Close a dialog / clear the search |
| `?` | This list of shortcuts, in the app |

In `Ctrl+K`, add a word after a tenant's name to go straight somewhere: *contoso page* (its page), *contoso report* (run its report), *contoso ps* (PowerShell), *contoso exchange* (or entra, intune, teams, sharepoint and the other admin centres).

---

## 19. Where your data is kept

| | Windows | Linux |
|---|---|---|
| Saved logins and activity (encrypted) | `%APPDATA%\TenantHop` | `~/.config/TenantHop` |
| Reports | `reports` in the data folder (encrypted) | `reports` in the data folder (encrypted) |
| Backups | `TenantHop Backups` beside the app | `TenantHop Backups` beside the AppImage, or `~/.config/TenantHop/Backups` for the .deb |

TenantHop only connects to Microsoft's sign-in and admin pages, Microsoft Graph and Exchange Online when you run a report, public DNS (Cloudflare, Google or your own) for mail checks, Microsoft's public tenant lookup when you use **Look up**, and the public list of TenantHop releases on GitHub for update checks. There are no accounts, no tracking and no cloud storage. Uninstalling TenantHop leaves your saved logins in place, so reinstalling picks them back up. To remove everything, delete the data folder and the backups folder.

---

## 20. Troubleshooting

**The email or password isn't filled in.**
Some tenants sign in through their own system (ADFS, Okta and similar) instead of Microsoft's page. For safety, TenantHop only ever types credentials into Microsoft's own sign-in page. Use the copy password button on the toolbar and paste it in.

**It stopped after "Your account or password is incorrect".**
That's deliberate: it never retries a wrong password, so it can't lock the account. TenantHop asks for the new password; type it and click **Save and sign in again**. If you chose **Not now**, fix the password with **Edit** in the details panel, then click **Sign in again** on the toolbar.

**I signed out inside a tab (or Microsoft timed me out) and now nothing fills in.**
TenantHop forgets the credentials for a tab as soon as you are signed in. Click **Sign in again** on the toolbar.

**Look up says it couldn't reach Microsoft.**
Check your internet connection and try again. The lookup is only a convenience; the tenant works the same without a tenant ID.

**"Can't open your saved logins" when TenantHop starts.**
The data folder was copied from another computer or user account, or your Windows profile was rebuilt. Restore an encrypted export (see section 15). Backups won't help here, because they are tied to the old account in the same way.

**Linux: the AppImage won't start on Ubuntu 24.04 or newer.**
Ubuntu blocks the browser sandbox AppImages rely on. Install the `.deb` instead.

**I use a passkey or a physical security key (FIDO2/YubiKey) for 2FA.**
By default TenantHop turns passkeys off, so Windows doesn't keep asking "which security key?" on every sign-in. Authenticator notifications, app codes and text codes are not affected. To use a passkey or security key for a tenant, edit it and tick **Allow passkey / security key sign-in**, then open it again (close its tab first if it's open). Passkeys you create are kept by Windows (or on the key), not in TenantHop, so closing a tab doesn't remove them.

**Windows says the app is from an unknown publisher.**
Expected for an unsigned app. Choose **More info → Run anyway**.

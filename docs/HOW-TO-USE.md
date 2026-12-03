# TenantHop: how to use it

TenantHop keeps your Microsoft 365 admin logins in one encrypted place and signs you in to each customer tenant in its own private tab. No more signing out and closing the browser to switch tenants.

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

> Your computer locks? TenantHop locks too (when an app password is set).

---

## 3. Add a tenant

1. Click **+ Add tenant** (or press `Ctrl+N`).
2. Fill in:
   - **Tenant name** (required), e.g. *Contoso Ltd*
   - **Admin email**, e.g. *admin@contoso.onmicrosoft.com*
   - **Tenant domain** (optional), e.g. *contoso.onmicrosoft.com*
   - **Password**. Click **Show** / **Hide** to see what you typed.
   - **Tags** (optional), separated by commas, e.g. *Retail, Priority*. Use these to filter the list.
   - **Allow passkey / security key sign-in** (optional). Tick this only if this admin account signs in with a passkey or a security key such as a YubiKey. When it's off, Windows won't ask "which security key?" every time you sign in. Authenticator, app codes and text codes work either way.
   - **Start page** (optional). Leave blank to land on the Microsoft 365 admin centre. Put e.g. `https://entra.microsoft.com` if a tenant should open somewhere else.
   - **Notes** (optional): anything useful, like who to call or licence details.
3. Click **Add tenant**.

To change one later, hover over it in the list and click the pencil.

---

## 4. Sign in to a tenant

1. Click the tenant in the list. Or press `Ctrl+K`, type part of its name, email, domain, tag or notes, and press `Enter`. Use `↑` `↓` to pick when several match.
2. A new tab opens showing **Signing in to …**. TenantHop tells Microsoft which admin account is signing in, so Microsoft skips its email screen, and TenantHop types the password behind the scenes. The page appears by itself when it's your turn. If you'd rather watch, click **Show the page now**.
3. **Do the 2FA step yourself**, whichever way that account uses:
   - **Authenticator app notification:** approve it on your phone (type the number shown if asked).
   - **Authenticator app code:** type the 6-digit code into the page.
   - **Text message:** type the code you receive.
4. You land in the admin centre. Do your work.

A yellow bar under the toolbar reminds you when a tab is waiting on the sign-in page. If something goes wrong, for example a wrong password, the page appears straight away so you can see Microsoft's message.

**Stay signed in?** TenantHop answers "No" for you. There's no point, because the tab's session is thrown away when you close it.

### Several tenants at once

Click another tenant and it opens in its own tab, completely separate from the first. Switch with the tabs at the top, or `Ctrl+Tab`. Clicking a tenant that is already open just switches to its tab. A green dot in the list shows which tenants are open.

### Links that open a new window

Some admin pages open others in a new window (for example the Exchange admin centre). In TenantHop these open as an extra tab for the **same** tenant, marked with **↗**, so you stay signed in as the right tenant.

### Closing a tab

Click the **×** on the tab (or `Ctrl+W`, or middle-click the tab). Its cookies and sign-in are wiped straight away. When a tenant has extra **↗** tabs, its sign-in is wiped when the last one closes. The next time you open that tenant it starts completely fresh, and it can never get mixed up with another tenant.

### Tabs you forget about

To keep forgotten signed-in admin tabs from hanging around, TenantHop closes a tenant's tabs (and clears its sign-in) once none of them has been used for **4 hours**. Change this, or turn it off, in **Settings → Security → Close tenant tabs left unused for**. A message tells you when it has closed one.

### The toolbar

| Button | What it does |
|---|---|
| ‹ › | Back and forward |
| ⟳ | Reload (`F5`) |
| ⌂ | Go back to the tenant's start page |
| 110% | Only shows when zoomed in or out. Click it to go back to 100%. |
| Admin centres ▾ | Opens Exchange, Entra, Intune, Defender, Purview, Teams, SharePoint or the Azure portal for **this** tenant, in an extra ↗ tab. You're already signed in. |
| Sign in again | Signs this tenant out completely and back in with the saved login. Use it if Microsoft signs you out, or something gets stuck. You do the 2FA again. |
| Copy email / Copy password | Copies to the clipboard. The password is cleared from the clipboard after 30 seconds. |
| Notes | Shows that tenant's notes beside the page |

### More room for the page

- Click the panel button at the far left of the tab bar (or press `Ctrl+B`) to **hide the tenant list**, so the page fills the window. Click it again, or press `Ctrl+K` to search, to bring the list back. TenantHop remembers which way you left it. While the list is hidden, messages appear in a thin bar under the page.
- Click **⛶** at the right of the toolbar (or press `F11`) for **full screen**. Press `F11` again to leave it.

### Find on a page and zoom

- `Ctrl+F` opens a find bar above the page. Type to search, `Enter` for the next match, `Shift+Enter` for the previous one, `Esc` to close.
- `Ctrl` `+` / `Ctrl` `-` zoom in and out, `Ctrl` `0` goes back to 100%. `Ctrl` + mouse wheel works too. Each tab keeps its own zoom.

Right-click inside a page for cut, copy, paste, back and reload.

---

## 5. Find tenants quickly

- **Search** matches the name, email, domain, tags and notes. Several words narrow it down.
- **All tags** filters to one tag.
- **Name A–Z / Recently used** changes the order.
- **Favourites:** hover over a tenant and click the ☆ star. Favourites (★) always stay at the top of the list, in either order.
- The **Home** tab shows your recently used tenants.

---

## 6. Delete and restore

- Hover over a tenant and click the bin icon. A message appears with **Undo** for a few seconds.
- Deleted tenants go to the **Recycle bin** (bottom of the list) for **30 days**, then they are removed for good.
- In the recycle bin you can **Restore** a tenant, **Delete forever**, or **Empty recycle bin**.

---

## 7. Backups

TenantHop backs itself up automatically:

- once straight after you first set it up, then
- **once a week** (it checks when it starts and every hour while open),
- keeping the **6 newest** (about 6 weeks).

Backups are saved in a folder called **TenantHop Backups** next to where TenantHop is installed. On Windows that's normally:

```
C:\Users\<you>\AppData\Local\Programs\TenantHop Backups
```

They sit beside the app folder, not inside it, because Windows updates replace the app folder and would otherwise delete them. If that folder can't be written to, TenantHop uses a `Backups` folder in its data folder instead.

In **Settings → Backups** you can **Back up now**, **Open folder**, **Change folder**, or **Restore** any backup.

Backups are encrypted exactly like your live data, which means **they can only be restored on the same computer and user account**. To move your logins to another computer, use an encrypted export (below).

---

## 8. Import and export

In **Settings → Import and export**:

- **Export (encrypted):** saves a `.tenanthop` file protected by a password you choose (at least 8 characters). Use this to move to another computer or keep an off-computer copy.
- **Export as spreadsheet (CSV):** saves everything, **including passwords, in plain readable text**. TenantHop warns you first. Delete the file when you're done with it.
- **Import:** accepts a `.tenanthop` export (it asks for that file's password) or a CSV spreadsheet. For CSV, the first row must be column names. TenantHop understands common ones: `name`/`tenant`/`client`, `email`/`username`/`login`, `password`, `domain`, `tags`/`group`, `notes`. Tenants already saved (same name and email) are skipped, so importing the same file twice won't create duplicates.

---

## 9. Moving to a new computer

1. On the old computer: **Settings → Export (encrypted)**, choose a password, save the file somewhere safe (USB stick, OneDrive).
2. Install TenantHop on the new computer and set it up.
3. **Settings → Import**, choose the file, enter its password.

---

## 10. Updates

TenantHop checks GitHub for a new version when it starts and twice a day. When there is one, a blue bar at the top of the tenant list says so. Click **Update now**: a progress bar shows the download, then TenantHop closes, installs the update and reopens, showing what's changed. The download is checked against the fingerprint GitHub publishes for it before anything is installed. Open tenant tabs close (their sign-ins are cleared); your tenants and settings are kept. On Linux with the `.deb`, the button says **Download** instead and opens the release page, because installing a `.deb` needs `sudo`. To see recent changes any time, use **Settings → About → What's new**.

---

## 11. Look and feel

Click the half-moon button at the top of the list to switch between **Match system**, **Light** and **Dark**, or choose in **Settings → Appearance**.

---

## 12. Keyboard shortcuts

| Keys | Action |
|---|---|
| `Ctrl+K` | Search tenants (works even inside a tenant page) |
| `Ctrl+F` | Find on the page (on the Home tab: search tenants) |
| `Ctrl` `+` / `-` / `0` | Zoom in / out / back to 100% |
| `Ctrl+B` | Hide / show the tenant list |
| `F11` | Full screen on / off |
| `↑` `↓` then `Enter` | Pick and open a search result |
| `Ctrl+N` | Add a tenant |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Ctrl+W` | Close the current tab (wipes its sign-in) |
| `F5` or `Ctrl+R` | Reload the page |
| `Alt+←` | Back |
| `Esc` | Close a dialog / clear the search |

---

## 13. Where your data is kept

| | Windows | Linux |
|---|---|---|
| Saved logins (encrypted) | `%APPDATA%\TenantHop` | `~/.config/TenantHop` |
| Backups | `TenantHop Backups` beside the app | `TenantHop Backups` beside the AppImage, or `~/.config/TenantHop/Backups` for the .deb |

Nothing is sent anywhere except to Microsoft's own sign-in and admin pages, plus the update check, which only reads the public list of TenantHop releases on GitHub. There are no accounts, no tracking and no cloud storage. Uninstalling TenantHop leaves your saved logins in place, so reinstalling picks them back up. To remove everything, delete the data folder and the backups folder.

---

## 14. Troubleshooting

**The email or password isn't filled in.**
Some tenants sign in through their own system (ADFS, Okta and similar) instead of Microsoft's page. For safety, TenantHop only ever types credentials into Microsoft's own sign-in page. Use **Copy password** on the toolbar and paste it in.

**It stopped after "Your account or password is incorrect".**
That's deliberate: it never retries a wrong password, so it can't lock the account. Fix the password in the tenant's settings (pencil icon), close the tab and open the tenant again.

**I signed out inside a tab (or Microsoft timed me out) and now nothing fills in.**
TenantHop forgets the credentials for a tab as soon as you are signed in. Click **Sign in again** on the toolbar.

**"Can't open your saved logins" when TenantHop starts.**
The data folder was copied from another computer or user account, or your Windows profile was rebuilt. Restore an encrypted export (see section 9). Backups won't help here, because they are tied to the old account in the same way.

**Linux: the AppImage won't start on Ubuntu 24.04 or newer.**
Ubuntu blocks the browser sandbox AppImages rely on. Install the `.deb` instead.

**I use a passkey or a physical security key (FIDO2/YubiKey) for 2FA.**
By default TenantHop turns passkeys off, so Windows doesn't keep asking "which security key?" on every sign-in. Authenticator notifications, app codes and text codes are not affected. To use a passkey or security key for a tenant, edit it (pencil icon) and tick **Allow passkey / security key sign-in**, then open it again (or close its tab first if it's open). Passkeys you create are kept by Windows (or on the key), not in TenantHop, so closing a tab doesn't remove them.

**Windows says the app is from an unknown publisher.**
Expected for an unsigned app. Choose **More info → Run anyway**.

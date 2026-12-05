# Oasis Realty Vin23 — Tra cứu bảng hàng

A mobile-first website for Oasis Realty Vin23 members. Members sign in using Google Sheet 01 and search the rental and transfer listings from Google Sheets 02 and 03.

## Features

- **Login (`/`)** checks the nickname against row 2 of sheet 01:
  - unknown nickname → "Bạn chưa là thành viên của Oasis Realty Vin23."
  - wrong password → "Sai mật khẩu"
  - correct → adds 1 to row 4 *Lượt đăng nhập*, writes the time to row 5 *Đăng nhập gần nhất*, and opens the search screen.
- **Session** expires after 30 minutes without activity. The welcome header shows the login count from row 4.
- **Search (`/tra-cuu`)** shows the combined listing count and lets members switch between Sheet 02 (`Sheet1` + `Sheet2`) and Sheet 03 (`Bảng hàng VIN 2` + `Bảng hàng VIN 3`). Quick search matches `Mã check` for all members, and also `Mã căn` for Admin, GDKD and GDCN, independently of the six filters.
- **Results** follow the order of source columns A–O in each listing's tab. Admin, GDKD and GDCN can see all results columns; other roles cannot see `Mã căn`, `SDT`/`Điện thoại` or `Chủ nhà`.
- **Search log**: each search is written to one cell in the member's column of Sheet 01, skipping the `Roles` row.
- **Call log**: each authorized phone-link click records the board, unit code, selected number and Vietnam-local timestamp in one cell under the member's nickname in `CalLog` (nickname on row 2, entries from row 3). This records the click, not whether the call connected.

## Tech

TanStack Start (React 19), Tailwind CSS 4, deployed on Netlify. Sheets are read through Google's CSV export. Writes go through a small Google Apps Script web app (`docs/google-apps-script.gs`).

## Setup: enabling member login with Sheet 01

1. Open sheet 01 → Extensions → Apps Script, paste `docs/google-apps-script.gs`, and set `SECRET`. The script opens Sheet 01 by ID, so change `MEMBERS_SHEET_ID` in the script only if using a different members spreadsheet.
2. If already deployed, use Deploy → Manage deployments → Edit → New version to publish the updated script without changing the URL. Otherwise use Deploy → New deployment → Web app, *Execute as: Me*, *Who has access: Anyone*. Copy the URL.
3. Set `APPS_SCRIPT_URL` to the deployed web app URL ending in `/exec` and `APPS_SCRIPT_SECRET` to the matching secret in Netlify. Make both available to Functions in each deploy context that should allow member login. Publish a new deploy in that context; existing deploys do not pick up the new values.

Keep Sheet 01 private once Apps Script is live: it contains passwords and activity logs. Sheets 02 and 03 use link-readable CSV exports, so the portal's role restrictions do not restrict access through a direct Google Sheets link.

Member login requires Apps Script and never falls back to the member CSV. After the Netlify deploy, sign in with a test member's nickname and password from Sheet 01. Confirm that `/tra-cuu` opens and that the member's login counter and timestamp update in rows 4 and 5. Opening the Apps Script URL in a browser only confirms the web app is reachable; it does not verify the shared secret or the login.

To verify activity logging, run a search and click the second phone link in a multi-number listing as Admin, GDKD or GDCN to check `CalLog`. Sign in separately as Sales and verify that the three restricted fields do not appear.

If the search header shows `Chưa nhận được vai trò`, check that column A of the member tab contains exactly one `Roles` label below row 5 and that the role is on that row, in the same column as the member's nickname in row 2. Row 6 is not required. Keep existing search history; new entries start at row 7 or after the `Roles` row, whichever is later. To confirm the updated script is deployed, open the same `/exec` URL used by the portal and check for `"rolesLookup":"by-label"`. Saving alone does not update the web app. After publishing, sign out and back in to refresh the role stored in the session.

If no signing secret is available, the sign-in page offers an explicitly labelled sample mode with synthetic listings, no contact information, and no Google Sheets reads or writes.

Optional variables: `SESSION_SECRET` (separate signing secret; falls back to `APPS_SCRIPT_SECRET`), `RENT_SHEET_ID`, `SALE_SHEET_ID`. The member spreadsheet is configured in Apps Script.

## Run locally

```bash
pnpm install
netlify dev
```

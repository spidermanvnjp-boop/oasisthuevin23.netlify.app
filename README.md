# Oasis Realty Vin23 — Tra cứu bảng hàng

A mobile-first website for Oasis Realty Vin23 members. Members sign in using Google Sheet 01 and search the rental and transfer listings from Google Sheets 02 and 03.

## Features

- **Login (`/`)** checks the nickname against row 2 of sheet 01:
  - unknown nickname → "Bạn chưa là thành viên của Oasis Realty Vin23."
  - wrong password → "Sai mật khẩu"
  - correct → adds 1 to row 4 *Lượt đăng nhập*, writes the time to row 5 *Đăng nhập gần nhất*, and opens the search screen.
- **Session** expires after 30 minutes without activity. The welcome header shows the login count from row 4.
- **Search (`/tra-cuu`)** shows the combined listing count and lets members switch between Sheet 02 (`Sheet1` + `Sheet2`) and Sheet 03 (`Bảng hàng VIN 2` + `Bảng hàng VIN 3`). Quick search matches either `Mã check` or `Mã căn` in the selected board, independently of the six filters.
- **Results** are limited to source columns A–O. Admin, GDKD and GDCN can see all results columns; other roles cannot see `Mã căn`, `SDT`/`Điện thoại` or `Chủ nhà`.
- **Search log**: each search is written to one cell in the member's column of Sheet 01, skipping the `Roles` row.
- **Call log**: each authorized phone-link click records the board, unit code, selected number and Vietnam-local timestamp in one cell under the member's nickname in `CalLog` (nickname on row 2, entries from row 3). This records the click, not whether the call connected.

## Tech

TanStack Start (React 19), Tailwind CSS 4, deployed on Netlify. Sheets are read through Google's CSV export. Writes go through a small Google Apps Script web app (`docs/google-apps-script.gs`).

## Setup: turning on writes to sheet 01

1. Open sheet 01 → Extensions → Apps Script, paste `docs/google-apps-script.gs`, and set `SECRET`. The script opens Sheet 01 by ID, so change `MEMBERS_SHEET_ID` in the script only if using a different members spreadsheet.
2. If already deployed, use Deploy → Manage deployments → Edit → New version to keep the same URL and activate `calllog`. Otherwise use Deploy → New deployment → Web app, *Execute as: Me*, *Who has access: Anyone*. Copy the URL.
3. In Netlify environment variables, set `APPS_SCRIPT_URL` (the URL) and `APPS_SCRIPT_SECRET` (the same secret), then redeploy.

Keep Sheet 01 private once Apps Script is live: it contains passwords and activity logs. Sheets 02 and 03 use link-readable CSV exports, so the portal's role restrictions do not restrict access through a direct Google Sheets link.

When either Apps Script setting is present, login never falls back to the CSV on a configuration or deployment error. Update the existing Apps Script deployment to a new version after changing the script, then verify with a test member: check the login counter and timestamp, run a search, and click a phone link as Admin, GDKD or GDCN to check `CalLog`.

If neither Apps Script setting is present, Sheet 01 writes are disabled. If `SESSION_SECRET` is configured separately and Sheet 01 is readable, the existing CSV login is read-only and does not grant privileged roles. If no signing secret is available, the sign-in page offers an explicitly labelled sample mode with synthetic listings, no contact information, and no Google Sheets reads or writes.

Optional variables: `SESSION_SECRET` (separate signing secret; falls back to `APPS_SCRIPT_SECRET`), `MEMBERS_SHEET_ID`, `RENT_SHEET_ID`, `SALE_SHEET_ID`.

## Run locally

```bash
pnpm install
netlify dev
```

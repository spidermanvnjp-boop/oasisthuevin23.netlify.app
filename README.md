# Oasis Realty Vin23 — Tra cứu bảng hàng

A mobile-first website for Oasis Realty Vin23 members. Members sign in with the nickname and password from the member Google Sheet (sheet 01), then filter and browse the listings Google Sheet (sheet 02).

## Features

- **Login (`/`)** checks the nickname against row 2 of sheet 01:
  - unknown nickname → "Bạn chưa là thành viên của Oasis Realty Vin23."
  - wrong password → "Sai mật khẩu"
  - correct → adds 1 to row 4 *Lượt đăng nhập*, writes the time to row 5 *Đăng nhập gần nhất*, and opens the search screen.
- **Search (`/tra-cuu`)** shows "Oasis Realty Vin23 chào mừng bạn" with the member's *Họ và tên*, plus dropdowns for Loại căn, Đường, Hướng, Diện tích, Giá and Tình trạng. Each dropdown is filled from the values in that column. A filter left on "Tất cả" matches everything.
- **Results** show every column of each matching row in sheet order (A, B, C…). Rows alternate background colours and are separated by a centred gold line 30% of the screen wide.
- **Search log**: each search is written to one cell in the member's column of sheet 01, starting at row 6, with the values separated by ",".

## Tech

TanStack Start (React 19), Tailwind CSS 4, deployed on Netlify. Sheets are read through Google's CSV export. Writes go through a small Google Apps Script web app (`docs/google-apps-script.gs`).

## Setup: turning on writes to sheet 01

1. Open sheet 01 → Extensions → Apps Script, paste `docs/google-apps-script.gs`, and set `SECRET`.
2. Deploy → New deployment → Web app, *Execute as: Me*, *Who has access: Anyone*. Copy the URL.
3. In Netlify environment variables, set `APPS_SCRIPT_URL` (the URL) and `APPS_SCRIPT_SECRET` (the same secret), then redeploy.

Until these are set, login is checked against the public CSV of sheet 01, but nothing is written back (no login count, last-login time or search log). Once the Apps Script is live, login is checked inside Google, so **sheet 01 can (and should) be set to private**, because it contains passwords. Sheet 02 must stay readable by "anyone with the link".

Optional variables: `SESSION_SECRET` (signs the login cookie; already set for deploys), `MEMBERS_SHEET_ID`, `LISTINGS_SHEET_ID`.

## Run locally

```bash
pnpm install
netlify dev
```

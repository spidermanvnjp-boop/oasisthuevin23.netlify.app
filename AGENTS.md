# AGENTS.md

Oasis Realty Vin23 member portal: a mobile-first TanStack Start app on Netlify. It handles login against Google Sheet 01 and filtered listing search over Google Sheet 02. All user-facing copy is in Vietnamese.

## Architecture

| Path | Purpose |
| --- | --- |
| `src/routes/index.tsx` | Login screen. Redirects to `/tra-cuu` if a session exists. |
| `src/routes/tra-cuu.tsx` | Search screen: welcome header, 6 native `<select>` filters, results list. Redirects to `/` without a session. |
| `src/lib/api.functions.ts` | `createServerFn` endpoints: `login`, `logout`, `getSession`, `getFilterOptions`, `searchListings`. Server modules are imported **dynamically inside handlers** so `node:crypto` and secrets stay out of the client bundle. |
| `src/lib/sheets.server.ts` | CSV export reader and parser, listing model plus filter column detection, and the Apps Script bridge (`verifyLogin`, `appendSearchLog`). 30s in-memory cache for listings (a cache only, not persistence). |
| `src/lib/session.server.ts` | HMAC-signed httpOnly cookie (`oasis_session`, 12h). |
| `src/components/logo.tsx` | Logo served via the Netlify Image CDN (`public/img/logo-oasis.png`). |
| `docs/google-apps-script.gs` | Apps Script the owner deploys on sheet 01. It handles `login` (verify, increment row 4, stamp row 5) and `log` (append to the first empty row ≥ 6 in the member's column). |

## Sheet layouts (non-obvious)

- **Sheet 01 is transposed**: column A holds the labels, and each further column is one member. Rows: 1 Họ và tên, 2 Nickname, 3 Pass, 4 Lượt đăng nhập, 5 Đăng nhập gần nhất, 6+ search log.
- **Sheet 02**: row 1 holds stray data. The header row is detected as the first row containing "Loại căn". Trailing columns without a header are dropped.
- Filters map to columns by header prefix (`FILTER_FIELDS`). Sheet 02 currently has **no "Hướng" column**, so that dropdown renders disabled ("Chưa có dữ liệu") and starts working as soon as the column is added.
- The price filter ("Giá đến") is an upper bound: it returns listings with price ≤ the chosen value (`parsePrice`; "8.000" and "8,000" both mean 8000), sorted from highest to lowest price. The other filters match exactly.
- Each column title gets an emoji (`headerIcon` in `src/lib/listing-boards.ts`, prefix match, 🔹 fallback), on the page and in the copied text.
- Every result has a Copy button that copies "🏠 Label: value" lines, so the listing can be pasted into Zalo.
- Dropdown values are sorted numerically when every value is numeric ("3,000" counts as 3000).

## Env vars

`APPS_SCRIPT_URL` and `APPS_SCRIPT_SECRET` are required for member login and Sheet 01 writes; there is no CSV fallback for login. `SESSION_SECRET` optionally signs cookies separately. `RENT_SHEET_ID`, `SALE_SHEET_ID` and `MEMBERS_SHEET_ID` are optional sheet ID overrides.

## Roles

Roles come from the "Roles" row of Sheet 01 (column A label). Apps Script returns it at login. If an older deployment omits it, the server reads it from Sheet 01's public CSV export (`lookupMemberRole`). Admin, GDKD and GDCN see every column (A–O). Other roles (Sales) don't see the Mã căn, SĐT or Chủ nhà columns. Quick search is a prefix match on Mã check or Mã căn for every role (exact matches first), and the typed code is written to the search log. The "Tìm kiếm kép" checkbox ANDs the code prefix with the filters (`combined: true`). Call clicks (Admin/GDKD/GDCN) go to the "CalLog" tab via the `calllog` Apps Script action; an older deployment answers `unknown_action`, surfaced as log status `outdated`.

## Conventions

- Theme colours live in `src/styles.css` (deep green `--primary`, gold `--gold*`, `.bg-oasis`, `.text-gold-gradient`). Fonts: Be Vietnam Pro (body) and Playfair Display (headings).
- Use native `<select>` for filters (better mobile pickers).
- Import with the `@/` alias. TypeScript is strict, and unused locals fail.
- `src/routeTree.gen.ts` is generated; don't edit it.

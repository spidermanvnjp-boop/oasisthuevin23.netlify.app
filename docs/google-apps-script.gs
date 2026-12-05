/**
 * Oasis Realty Vin23 — Google Apps Script cho file Google Sheet 01 (thành viên).
 *
 * Cách cài đặt (làm 1 lần):
 * 1. Mở Google Sheet 01 → Tiện ích mở rộng (Extensions) → Apps Script.
 * 2. Xoá nội dung mặc định, dán toàn bộ file này vào, sửa SECRET bên dưới
 *    thành một chuỗi bí mật bất kỳ (ví dụ 32 ký tự ngẫu nhiên). Bấm Lưu.
 * 3. Triển khai (Deploy) → Tùy chọn triển khai mới (New deployment)
 *    → Loại: Ứng dụng web (Web app)
 *    → Thực thi dưới dạng (Execute as): Tôi (Me)
 *    → Ai có quyền truy cập (Who has access): Bất kỳ ai (Anyone)
 *    → Triển khai, cấp quyền, rồi sao chép "URL ứng dụng web".
 * 4. Trên Netlify (Project configuration → Environment variables) thêm:
 *      APPS_SCRIPT_URL    = URL ứng dụng web vừa sao chép
 *      APPS_SCRIPT_SECRET = đúng chuỗi SECRET ở bước 2
 *    rồi Deploy lại website.
 * 5. Kiểm tra: mở URL ứng dụng web trên trình duyệt, thấy {"status":"ok"} là đúng.
 *    Cập nhật bản này: dán đè, giữ nguyên SECRET đang dùng, rồi Deploy → Quản lý
 *    triển khai → sửa (bút chì) → Phiên bản: Phiên bản mới → Triển khai (URL giữ nguyên).
 *    Lưu ý: mỗi lần sửa script phải Deploy → Quản lý triển khai → sửa → Phiên bản mới.
 *
 * Bố cục sheet: cột A là nhãn, mỗi cột tiếp theo là 1 thành viên.
 *   Dòng 1 Họ và tên | 2 Nickname | 3 Pass | 4 Lượt đăng nhập |
 *   5 Đăng nhập gần nhất | 6 Roles | 7+ lịch sử tìm kiếm (mỗi lần tìm 1 ô).
 *   CalLog: dòng 1 Họ và tên, dòng 2 Nickname, dòng 3+ lịch sử bấm gọi.
 */

const SECRET = 'THAY_BANG_CHUOI_BI_MAT_CUA_BAN'
const MEMBERS_SHEET_ID = '14xCotPcjd_bxMYIrFkXVFHzoPYGOQHbtrhc4jw2_zYQ'
const TIMEZONE = 'Asia/Ho_Chi_Minh'

const ROW_NAME = 1
const ROW_NICKNAME = 2
const ROW_PASS = 3
const ROW_LOGIN_COUNT = 4
const ROW_LAST_LOGIN = 5
const ROW_LOG_START = 6

function doPost(e) {
  let body
  try {
    body = JSON.parse(e.postData.contents)
  } catch (err) {
    return json({ status: 'error', message: 'bad_request' })
  }
  if (SECRET === 'THAY_BANG_CHUOI_BI_MAT_CUA_BAN' || !body || body.secret !== SECRET) {
    return json({ status: 'forbidden' })
  }

  // The website retries calls that Google leaves hanging. Each call carries a
  // requestId; replaying the stored answer keeps a retried login from being
  // counted (or a search from being logged) twice.
  const cache = CacheService.getScriptCache()
  const cacheKey = body.requestId ? 'req:' + String(body.requestId).slice(0, 100) : ''
  const cached = cacheKey ? cache.get(cacheKey) : null
  if (cached) return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON)

  const lock = LockService.getScriptLock()
  if (!lock.tryLock(5000)) return json({ status: 'error', message: 'busy' })
  try {
    const result = handle(body)
    const text = JSON.stringify(result)
    if (cacheKey && result.status !== 'error') cache.put(cacheKey, text, 600)
    return ContentService.createTextOutput(text).setMimeType(ContentService.MimeType.JSON)
  } catch {
    return json({ status: 'error', message: 'sheet_operation_failed' })
  } finally {
    lock.releaseLock()
  }
}

function handle(body) {
  const sheet = getSheet()
  const col = findMemberColumn(sheet, body.nickname)
  const rolesRow = findRolesRow(sheet)
  const role = col > 0 && rolesRow ? cleanRole(sheet.getRange(rolesRow, col).getDisplayValue()) : ''

  if (body.action === 'login') {
    if (col < 0) return { status: 'not_member' }
    const pass = sheet.getRange(ROW_PASS, col).getDisplayValue().trim()
    if (!pass || pass !== String(body.password || '').trim()) {
      return { status: 'wrong_password' }
    }
    const countCell = sheet.getRange(ROW_LOGIN_COUNT, col)
    const count = (Number(countCell.getValue()) || 0) + 1
    countCell.setValue(count)
    sheet
      .getRange(ROW_LAST_LOGIN, col)
      .setNumberFormat('@')
      .setValue(Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yyyy HH:mm:ss'))
    SpreadsheetApp.flush()
    return {
      status: 'ok',
      name: String(sheet.getRange(ROW_NAME, col).getValue()).trim(),
      nickname: String(sheet.getRange(ROW_NICKNAME, col).getValue()).trim(),
      loginCount: count,
      role: role,
    }
  }

  if (body.action === 'log') {
    if (col < 0) return { status: 'not_member' }
    const row = appendEntry(sheet, col, ROW_LOG_START, rolesRow, body.entry)
    SpreadsheetApp.flush()
    return { status: 'ok', row: row }
  }

  if (body.action === 'calllog') {
    if (col < 0) return { status: 'not_member' }
    if (['admin', 'gdkd', 'gdcn'].indexOf(memberKey(role)) < 0) return { status: 'forbidden' }

    const ss = sheet.getParent()
    const calls = ss.getSheetByName('CalLog') || ss.insertSheet('CalLog')
    if (calls.getLastColumn() === 0) {
      calls.getRange(1, 1, 2, 1).setValues([['Họ và tên'], ['Nickname']])
    }
    const nickname = sheet.getRange(ROW_NICKNAME, col).getDisplayValue().trim()
    let callCol = findMemberColumn(calls, nickname)
    if (callCol < 0) {
      callCol = Math.max(calls.getLastColumn() + 1, 2)
      if (callCol > calls.getMaxColumns()) calls.insertColumnAfter(calls.getMaxColumns())
      const name = sheet.getRange(ROW_NAME, col).getDisplayValue().trim()
      calls.getRange(1, callCol, 2, 1).setValues([[name], [nickname]])
    }
    const row = appendEntry(calls, callCol, 3, 0, body.entry)
    SpreadsheetApp.flush()
    return { status: 'ok', row: row }
  }

  return { status: 'error', message: 'unknown_action' }
}

// Mở URL ứng dụng web trên trình duyệt: thấy {"status":"ok"...} là đã triển khai đúng.
function doGet() {
  return json({ status: 'ok', app: 'Oasis Realty Vin23' })
}

function appendEntry(sheet, col, start, skip, entry) {
  const lastRow = Math.max(sheet.getLastRow(), start)
  const values = sheet.getRange(start, col, lastRow - start + 1, 1).getValues()
  let row = start
  while (row <= lastRow && (row === skip || values[row - start][0] !== '')) row++
  if (row > sheet.getMaxRows()) sheet.insertRowAfter(sheet.getMaxRows())
  sheet.getRange(row, col).setNumberFormat('@').setValue(String(entry || ''))
  return row
}

function memberKey(value) {
  return String(value || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, ' ')
}

function cleanRole(value) {
  return value.replace(/[\u200B-\u200D\uFEFF]/g, '').trim()
}

function findRolesRow(sheet) {
  const labels = sheet.getRange(1, 1, Math.max(ROW_LAST_LOGIN, sheet.getLastRow()), 1).getDisplayValues()
  const roleLabels = labels.map(([label]) => memberKey(cleanRole(label)).replace(/\s*[:：]$/, ''))
  const rolesIndex = roleLabels.indexOf('roles')
  return (rolesIndex >= 0 ? rolesIndex : roleLabels.indexOf('role')) + 1
}

function getSheet() {
  const ss = SpreadsheetApp.openById(MEMBERS_SHEET_ID)
  const members = ss.getSheetByName('Sheet1')
  if (members) return members
  const sheets = ss.getSheets()
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getSheetId() === 0) return sheets[i]
  }
  return sheets[0]
}

function findMemberColumn(sheet, nickname) {
  const target = memberKey(nickname)
  if (!target) return -1
  const lastCol = sheet.getLastColumn()
  if (lastCol < 2) return -1
  const nicks = sheet.getRange(ROW_NICKNAME, 1, 1, lastCol).getDisplayValues()[0]
  for (let c = 1; c < nicks.length; c++) {
    if (memberKey(nicks[c]) === target) return c + 1
  }
  return -1
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  )
}

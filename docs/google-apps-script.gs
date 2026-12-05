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
 *    Lưu ý: mỗi lần sửa script phải Deploy → Quản lý triển khai → sửa → Phiên bản mới.
 *
 * Bố cục sheet: cột A là nhãn, mỗi cột tiếp theo là 1 thành viên.
 *   Dòng 1 Họ và tên | 2 Nickname | 3 Pass | 4 Lượt đăng nhập |
 *   Dòng 5 Đăng nhập gần nhất. Đặt một nhãn Roles ở cột A sau dòng 5
 *   và điền vai trò cùng cột với nickname. Lịch sử tìm kiếm mới được ghi
 *   từ dòng 7 trở đi, sau dòng Roles nếu có; không cần di chuyển lịch sử cũ.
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
const ROW_LOG_START = 7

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

  // Website gửi lại cùng requestId khi kết nối tới Google bị treo; mỗi
  // requestId chỉ được xử lý một lần (không tăng lượt đăng nhập/ghi log 2 lần).
  const cache = typeof CacheService === 'undefined' ? null : CacheService.getScriptCache()
  const cacheKey = body.requestId ? 'req:' + String(body.requestId).slice(0, 80) : ''

  const lock = LockService.getScriptLock()
  if (!lock.tryLock(10000)) return json({ status: 'error', message: 'busy' })
  try {
    if (cache && cacheKey) {
      const seen = cache.get(cacheKey)
      if (seen) return text(seen)
    }
    const result = handle(body)
    const out = JSON.stringify(result)
    if (cache && cacheKey && result.status !== 'error') cache.put(cacheKey, out, 600)
    return text(out)
  } catch (err) {
    return json({ status: 'error', message: 'sheet_operation_failed' })
  } finally {
    lock.releaseLock()
  }
}

function handle(body) {
  const sheet = getSheet()
  const col = findMemberColumn(sheet, body.nickname)

  if (body.action === 'login') {
    if (col < 0) return { status: 'not_member' }
    // Đọc một lần toàn bộ ô cần dùng của cột thành viên (nhanh hơn đọc từng ô).
    const roleRows = findRoleRows(sheet)
    const roleRow = roleRows.length === 1 ? roleRows[0] : 0
    const height = Math.max(ROW_LAST_LOGIN, roleRow)
    const cells = sheet
      .getRange(1, col, height, 1)
      .getDisplayValues()
      .map((r) => String(r[0]))
    const pass = cells[ROW_PASS - 1].trim()
    if (!pass || pass !== String(body.password || '').trim()) {
      return { status: 'wrong_password' }
    }
    const count =
      (Number(cells[ROW_LOGIN_COUNT - 1].replace(/[.,\s]/g, '')) || 0) + 1
    sheet.getRange(ROW_LAST_LOGIN, col).setNumberFormat('@')
    sheet
      .getRange(ROW_LOGIN_COUNT, col, 2, 1)
      .setValues([[count], [Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yyyy HH:mm:ss')]])
    SpreadsheetApp.flush()
    return {
      status: 'ok',
      name: cells[ROW_NAME - 1].trim(),
      nickname: cells[ROW_NICKNAME - 1].trim(),
      loginCount: count,
      role: roleRow ? cleanRole(cells[roleRow - 1]) : '',
    }
  }

  if (body.action === 'log') {
    if (col < 0) return { status: 'not_member' }
    const roleRows = findRoleRows(sheet)
    const lastRoleRow = roleRows[roleRows.length - 1] || 0
    const start = Math.max(ROW_LOG_START, lastRoleRow + 1)
    const row = appendEntry(sheet, col, start, body.entry)
    SpreadsheetApp.flush()
    return { status: 'ok', row: row }
  }

  if (body.action === 'calllog') {
    if (col < 0) return { status: 'not_member' }
    const role = memberKey(readMemberRole(sheet, col))
    if (!['admin', 'gdkd', 'gdcn'].includes(role)) return { status: 'forbidden' }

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
    const row = appendEntry(calls, callCol, 3, body.entry)
    SpreadsheetApp.flush()
    return { status: 'ok', row: row }
  }

  return { status: 'error', message: 'unknown_action' }
}

// Mở URL ứng dụng web trên trình duyệt: thấy {"status":"ok"...} là đã triển khai đúng.
function doGet() {
  return json({ status: 'ok', app: 'Oasis Realty Vin23', rolesLookup: 'by-label', requestDedupe: true })
}

function appendEntry(sheet, col, start, entry) {
  const lastRow = sheet.getLastRow()
  let row = start
  if (start <= lastRow) {
    const values = sheet.getRange(start, col, lastRow - start + 1, 1).getValues()
    while (row <= lastRow && values[row - start][0] !== '') row++
  }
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

function findRoleRows(sheet) {
  const firstRow = ROW_LAST_LOGIN + 1
  const lastRow = sheet.getLastRow()
  if (lastRow < firstRow) return []
  const labels = sheet.getRange(firstRow, 1, lastRow - firstRow + 1, 1).getDisplayValues()
  return labels.flatMap(([label], offset) =>
    /^roles?\s*:?$/i.test(cleanRole(label).normalize('NFKC')) ? [firstRow + offset] : [],
  )
}

function readMemberRole(sheet, col) {
  const rows = findRoleRows(sheet)
  if (rows.length !== 1) return ''
  return cleanRole(sheet.getRange(rows[0], col).getDisplayValue())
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
  return text(JSON.stringify(obj))
}

function text(str) {
  return ContentService.createTextOutput(str).setMimeType(ContentService.MimeType.JSON)
}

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
 *   5 Đăng nhập gần nhất | 6+ lịch sử tìm kiếm (mỗi lần tìm 1 ô).
 */

const SECRET = 'THAY_BANG_CHUOI_BI_MAT_CUA_BAN'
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
  if (!body || body.secret !== SECRET) return json({ status: 'forbidden' })

  const lock = LockService.getScriptLock()
  lock.waitLock(15000)
  try {
    const sheet = getSheet()
    const col = findMemberColumn(sheet, body.nickname)

    if (body.action === 'login') {
      if (col < 0) return json({ status: 'not_member' })
      const pass = String(sheet.getRange(ROW_PASS, col).getValue()).trim()
      if (pass !== String(body.password || '').trim()) {
        return json({ status: 'wrong_password' })
      }
      const countCell = sheet.getRange(ROW_LOGIN_COUNT, col)
      const count = (Number(countCell.getValue()) || 0) + 1
      countCell.setValue(count)
      sheet
        .getRange(ROW_LAST_LOGIN, col)
        .setNumberFormat('@')
        .setValue(Utilities.formatDate(new Date(), TIMEZONE, 'dd/MM/yyyy HH:mm:ss'))
      return json({
        status: 'ok',
        name: String(sheet.getRange(ROW_NAME, col).getValue()).trim(),
        nickname: String(sheet.getRange(ROW_NICKNAME, col).getValue()).trim(),
        loginCount: count,
        searchCount: countSearches(sheet, col),
      })
    }

    if (body.action === 'log') {
      if (col < 0) return json({ status: 'not_member' })
      const lastRow = Math.max(sheet.getLastRow(), ROW_LOG_START)
      const values = sheet
        .getRange(ROW_LOG_START, col, lastRow - ROW_LOG_START + 1, 1)
        .getValues()
      let row = ROW_LOG_START
      for (let i = 0; i < values.length; i++) {
        if (values[i][0] === '' || values[i][0] === null) break
        row = ROW_LOG_START + i + 1
      }
      sheet.getRange(row, col).setNumberFormat('@').setValue(String(body.entry || ''))
      return json({ status: 'ok', row: row, searchCount: countSearches(sheet, col) })
    }

    return json({ status: 'error', message: 'unknown_action' })
  } catch (err) {
    return json({ status: 'error', message: String(err) })
  } finally {
    lock.releaseLock()
  }
}

// Mở URL ứng dụng web trên trình duyệt: thấy {"status":"ok"...} là đã triển khai đúng.
function doGet() {
  return json({ status: 'ok', app: 'Oasis Realty Vin23' })
}

// Đếm số ô lịch sử tìm kiếm (không trống) từ dòng 6 trở xuống trong cột thành viên.
function countSearches(sheet, col) {
  const lastRow = sheet.getLastRow()
  if (lastRow < ROW_LOG_START) return 0
  const values = sheet.getRange(ROW_LOG_START, col, lastRow - ROW_LOG_START + 1, 1).getValues()
  let n = 0
  for (let i = 0; i < values.length; i++) {
    if (values[i][0] !== '' && values[i][0] !== null) n++
  }
  return n
}

function getSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet()
  const sheets = ss.getSheets()
  for (let i = 0; i < sheets.length; i++) {
    if (sheets[i].getSheetId() === 0) return sheets[i]
  }
  return sheets[0]
}

function findMemberColumn(sheet, nickname) {
  const target = String(nickname || '').trim().toLowerCase()
  if (!target) return -1
  const lastCol = sheet.getLastColumn()
  if (lastCol < 2) return -1
  const nicks = sheet.getRange(ROW_NICKNAME, 1, 1, lastCol).getValues()[0]
  for (let c = 1; c < nicks.length; c++) {
    if (String(nicks[c]).trim().toLowerCase() === target) return c + 1
  }
  return -1
}

function json(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  )
}

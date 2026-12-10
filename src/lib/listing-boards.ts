export const BOARD_KEYS = ['thue', 'cn'] as const
export type BoardKey = (typeof BOARD_KEYS)[number]

export const BOARD_LABELS: Record<BoardKey, string> = {
  thue: 'Bảng hàng thuê',
  cn: 'Bảng hàng CN',
}

export function splitPhones(value: string) {
  return value
    .split(/[;,]/)
    .map((part) => part.trim())
    .filter(Boolean)
}

export function dialablePhone(value: string) {
  const digits = value.replace(/[\s.()-]/g, '')
  return /^\+?\d{3,15}$/.test(digits) ? digits : null
}

/**
 * Emoji shown before each column title (on the page and in the copied text
 * pasted into Zalo). Matched by header prefix, so "Diện tích (M2)" still gets
 * 📐; more specific names come first ("Đơn giá" before "Giá").
 */
const HEADER_ICONS: [string, string][] = [
  ['thời gian cập nhật', '🕒'],
  ['ngày', '📅'],
  ['mã check', '🔖'],
  ['mã căn', '🏷️'],
  ['loại căn', '🏠'],
  ['đường', '🛣️'],
  ['hướng', '🧭'],
  ['diện tích', '📐'],
  ['đơn giá', '💵'],
  ['giá', '💰'],
  ['bao phí', '🧾'],
  ['pháp lý', '📜'],
  ['tình trạng', '🔑'],
  ['ảnh', '📸'],
  ['video', '📸'],
  ['chủ nhà', '👤'],
  ['sđt', '📞'],
  ['sdt', '📞'],
  ['số điện thoại', '📞'],
  ['điện thoại', '📞'],
  ['nội dung', '💬'],
  ['ghi chú', '📝'],
]

export function headerIcon(header: string) {
  const h = header.normalize('NFC').toLowerCase().trim()
  return HEADER_ICONS.find(([name]) => h.startsWith(name))?.[1] ?? '🔹'
}

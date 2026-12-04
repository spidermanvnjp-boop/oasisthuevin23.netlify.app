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

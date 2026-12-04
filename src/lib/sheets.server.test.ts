import { afterEach, describe, expect, it, vi } from 'vitest'

import { dialablePhone, splitPhones } from './listing-boards'
import { codeKey, getListings, visibleColumns } from './sheets.server'

afterEach(() => vi.unstubAllGlobals())

describe('listing boards', () => {
  it('uses only sample listings in sample mode without reading Google Sheets', async () => {
    const fetchSheet = vi.fn()
    vi.stubGlobal('fetch', fetchSheet)
    const listings = await getListings('thue', true)
    expect(listings.rows[0].cells[listings.maCheckCol]).toBe('MAU-THUE')
    expect(listings.phoneColumns).toEqual([])
    expect(fetchSheet).not.toHaveBeenCalled()
  })
  it('combines both CN tabs, aligns reordered codes and never maps columns by position', async () => {
    const tabs = [
      'Ghi chú\nMã căn,Mã check,Loại căn,SDT,Chủ nhà,A,B,C,D,E,F,G,H,I,O,P\nA1,CK1,Biệt thự,0901,Chủ A,,,,,,,,,,,bí mật\n,,\n',
      'Mã check,Mã căn,Loại căn,Điện thoại,Đường\nCK2,A2,Liền kề,0902,Đường B\n',
    ]
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(new Response(tabs[0]))
        .mockResolvedValueOnce(new Response(tabs[1])),
    )

    const listings = await getListings('cn')
    expect(listings.rows.map((row) => row.cells[listings.maCanCol])).toEqual([
      'A1',
      'A2',
    ])
    expect(listings.rows.map((row) => row.cells[listings.maCheckCol])).toEqual([
      'CK1',
      'CK2',
    ])
    expect(listings.rows[1].cells[listings.headers.indexOf('SDT')]).toBe('')
    expect(listings.headers).not.toContain('P')
    expect(listings.rows[0].cells).not.toContain('bí mật')

    for (const role of ['Sales', 'sales', '']) {
      const headers = visibleColumns(listings, role).map(
        (index) => listings.headers[index],
      )
      expect(headers).not.toEqual(expect.arrayContaining(['Mã căn']))
      expect(headers).not.toContain('SDT')
      expect(headers).not.toContain('Điện thoại')
      expect(headers).not.toContain('Chủ nhà')
      expect(headers).toContain('Mã check')
    }
    for (const role of [' Admin ', 'GDKD', 'GDCN']) {
      expect(visibleColumns(listings, role)).toHaveLength(
        listings.headers.length,
      )
    }
  })

  it('normalizes quick search keys and treats each phone number independently', () => {
    expect(codeKey('  Vin 2-01 ')).toBe(codeKey('VIN2-01'))
    expect(
      splitPhones('090 123 4567; +84 901 234 568, 090.123.4569').map(
        dialablePhone,
      ),
    ).toEqual(['0901234567', '+84901234568', '0901234569'])
    expect(dialablePhone('https://example.com')).toBeNull()
  })
})

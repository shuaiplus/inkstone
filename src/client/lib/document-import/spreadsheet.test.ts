import { describe, expect, it } from 'vitest'
import { createZip } from '@shared/zip'
import { initI18n, t } from '../i18n'
import { convertSpreadsheetFile, formatSheetTable, parseCsv } from './spreadsheet'

function buildMinimalXlsx(): File {
  const enc = new TextEncoder()
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>`
  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Revenue" sheetId="1" r:id="rId1"/>
    <sheet name="EmptySheet" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`
  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
</Relationships>`
  const sheet1 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetData>
    <row r="1">
      <c r="A1" t="inlineStr"><is><t>Item | Name</t></is></c>
      <c r="B1" t="inlineStr"><is><t>Amount</t></is></c>
    </row>
    <row r="2">
      <c r="A2" t="inlineStr"><is><t>Notebook</t></is></c>
      <c r="B2"><v>42</v></c>
    </row>
  </sheetData>
</worksheet>`
  const sheet2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>`

  const zipBytes = createZip([
    { path: '[Content_Types].xml', data: enc.encode(contentTypes) },
    { path: '_rels/.rels', data: enc.encode(rootRels) },
    { path: 'xl/workbook.xml', data: enc.encode(workbook) },
    { path: 'xl/_rels/workbook.xml.rels', data: enc.encode(workbookRels) },
    { path: 'xl/worksheets/sheet1.xml', data: enc.encode(sheet1) },
    { path: 'xl/worksheets/sheet2.xml', data: enc.encode(sheet2) },
  ])
  const buffer = zipBytes.buffer.slice(zipBytes.byteOffset, zipBytes.byteOffset + zipBytes.byteLength) as ArrayBuffer
  return new File([buffer], 'budget.xlsx', {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
}

describe('spreadsheet import', () => {
  it('parses CSV with BOM, quotes, commas, and line breaks', async () => {
    await initI18n()
    const rows = parseCsv('\uFEFFName,Notes\r\n"Alice, A.","Line 1\n""Quoted"""\r\nBob,Simple\r\n')
    expect(rows).toEqual([
      ['Name', 'Notes'],
      ['Alice, A.', 'Line 1\n"Quoted"'],
      ['Bob', 'Simple'],
    ])
    const table = formatSheetTable(rows)
    expect(table).toBe('| Name | Notes |\n| --- | --- |\n| Alice, A. | Line 1<br>"Quoted" |\n| Bob | Simple |')
  })

  it('converts a multi-sheet .xlsx workbook into one note with sheet headings', async () => {
    await initI18n()
    const result = await convertSpreadsheetFile(buildMinimalXlsx())
    expect(result.notes).toHaveLength(1)
    const note = result.notes[0]!
    expect(note.title).toBe('budget')
    expect(note.content).toContain('## Revenue')
    expect(note.content).toContain('| Item \\| Name | Amount |')
    expect(note.content).toContain('| Notebook | 42 |')
    expect(note.content).toContain(`## EmptySheet\n\n${t('import.empty_sheet')}`)
  })
})

// Tạo tệp Excel (.xlsx) tối giản, không cần thư viện ngoài (chỉ dùng fflate để nén).
// sheets: [{ name, columns: [{ header, width? }], rows: [[...]] }]
const { zipSync, strToU8 } = require('fflate');

const esc = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // bỏ ký tự điều khiển không hợp lệ trong XML
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function colName(i) {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function cell(ref, v, style) {
  if (v === null || v === undefined || v === '') return '';
  const s = style ? ` s="${style}"` : '';
  if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}"${s}><v>${v}</v></c>`;
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

// Trang theo biểu mẫu giấy: tiêu đề đơn vị / quốc hiệu, tên biểu mẫu, bảng, chỗ ký, mã biểu mẫu; in ngang vừa bề rộng A4.
// sheet.form = { left: [...], right: [...], title, code, footnote?, signs: [{ title, name }] }
function formSheetXml(sheet) {
  const { form, columns } = sheet;
  const nCol = columns.length;
  // Chia đôi theo BỀ RỘNG cột (không theo số cột) để tên đơn vị không bị cắt.
  const total = columns.reduce((t, c) => t + (c.width || 14), 0);
  let half = 1;
  for (let w = columns[0].width || 14; half < nCol - 1 && w + (columns[half].width || 14) / 2 < total / 2; half += 1) w += columns[half].width || 14;
  const rows = [];
  const merges = [];
  let r = 0;
  const put = (cells, opts = '') => { r += 1; rows.push(`<row r="${r}"${opts}>${cells.join('')}</row>`); return r; };
  const span = (from, to) => { if (to > from) merges.push(`${colName(from)}${r}:${colName(to)}${r}`); };
  const pair = (a, b, style) => {
    const n = r + 1;
    put([cell(`${colName(0)}${n}`, a, style), cell(`${colName(half)}${n}`, b, style)]);
    span(0, half - 1); span(half, nCol - 1);
  };
  for (let i = 0; i < Math.max(form.left.length, form.right.length); i += 1) pair(form.left[i], form.right[i], 4);
  put([]);
  put([cell(`A${r + 1}`, form.title, 3)], ' ht="26" customHeight="1"'); span(0, nCol - 1);
  const head = put(columns.map((c, i) => cell(`${colName(i)}${r + 1}`, c.sub ? `${c.header}\n${c.sub}` : c.header, 1)));
  sheet.rows.forEach((row) => { const n = r + 1; put(row.map((v, i) => cell(`${colName(i)}${n}`, v === '' || v === null || v === undefined ? ' ' : v, columns[i].left ? 2 : 5))); });
  if (form.footnote) { put([cell(`A${r + 1}`, form.footnote, 6)]); span(0, nCol - 1); }
  put([]);
  pair(form.signs[0].title, form.signs[1].title, 7);
  put([]); put([]); put([]);
  pair(form.signs[0].name, form.signs[1].name, 4);
  const cols = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('');
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${cols}</cols><sheetData>${rows.join('')}</sheetData>`
    + (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
    + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.2" footer="0.3"/>'
    + '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>'
    + `<headerFooter><oddHeader>&amp;R${esc(form.code)}</oddHeader><oddFooter>&amp;LTT 16&amp;RTrang &amp;P/&amp;N</oddFooter></headerFooter>`
    + '</worksheet>';
}

function sheetXml(sheet) {
  if (sheet.form) return formSheetXml(sheet);
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || Math.min(60, Math.max(10, String(c.header).length + 2))}" customWidth="1"/>`).join('');
  const rows = [];
  rows.push(`<row r="1">${sheet.columns.map((c, i) => cell(`${colName(i)}1`, c.header, 1)).join('')}</row>`);
  sheet.rows.forEach((r, ri) => {
    const n = ri + 2;
    rows.push(`<row r="${n}">${r.map((v, i) => cell(`${colName(i)}${n}`, v, 2)).join('')}</row>`);
  });
  const lastCol = colName(Math.max(0, sheet.columns.length - 1));
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    + `<cols>${cols}</cols><sheetData>${rows.join('')}</sheetData>`
    + `<autoFilter ref="A1:${lastCol}${sheet.rows.length + 1}"/>`
    + '</worksheet>';
}

const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="14"/><name val="Times New Roman"/></font><font><sz val="11"/><name val="Times New Roman"/></font><font><b/><sz val="11"/><name val="Times New Roman"/></font></fonts>'
  + '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/><bgColor indexed="64"/></patternFill></fill></fills>'
  + '<borders count="2"><border/><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right>'
  + '<top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border></borders>'
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + '<cellXfs count="8"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" shrinkToFit="1"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '</cellXfs></styleSheet>';

// Bảng lọc (danh sách thô) → vùng lọc tự động; trang biểu mẫu → lặp hàng tiêu đề khi in.
function definedNames(sheets, safeName) {
  const names = sheets.map((s, i) => {
    const q = `'${esc(safeName(s.name, i))}'!`;
    if (s.form) { const head = Math.max(s.form.left.length, s.form.right.length) + 3; return `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${q}$${head}:$${head}</definedName>`; }
    return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${q}$A$1:$${colName(Math.max(0, s.columns.length - 1))}$${s.rows.length + 1}</definedName>`;
  });
  return `<definedNames>${names.join('')}</definedNames>`;
}

// Bảng biểu mẫu (src/reports.js) → tệp Excel có tiêu đề đơn vị lấy từ trang Cấu hình.
function sendFormXlsx(res, filename, table, { pr, dateText, signs }) {
  sendXlsx(res, filename, [{
    name: table.formCode, columns: table.columns, rows: table.rows,
    form: { left: [pr.org_line1, pr.org_line2], right: ['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 'Độc lập – Tự do – Hạnh phúc', `${pr.place}, ngày ${dateText}`], title: table.title, code: table.formCode, footnote: table.footnote, signs },
  }]);
}

function buildXlsx(sheets) {
  const safeName = (n, i) => (String(n || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || `Sheet${i + 1}`);
  const files = {
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
      + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
      + '<Default Extension="xml" ContentType="application/xml"/>'
      + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
      + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
      + '</Types>',
    '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
      + '</Relationships>',
    'xl/workbook.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
      + sheets.map((s, i) => `<sheet name="${esc(safeName(s.name, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')
      + '</sheets>'
      + definedNames(sheets, safeName)
      + '</workbook>',
    'xl/_rels/workbook.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
      + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')
      + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
      + '</Relationships>',
    'xl/styles.xml': STYLES,
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s); });
  const u8 = {};
  for (const [k, v] of Object.entries(files)) u8[k] = strToU8(v);
  return Buffer.from(zipSync(u8, { level: 6 }));
}

// Gửi tệp xlsx về trình duyệt.
function sendXlsx(res, filename, sheets) {
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buildXlsx(sheets));
}

// Gửi tệp CSV (UTF-8 có BOM để Excel đọc đúng tiếng Việt).
function sendCsv(res, filename, columns, rows) {
  const cellCsv = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map((c) => cellCsv(c.header)).join(',')];
  for (const r of rows) lines.push(r.map(cellCsv).join(','));
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('﻿' + lines.join('\r\n'));
}

module.exports = { buildXlsx, sendXlsx, sendFormXlsx, sendCsv };

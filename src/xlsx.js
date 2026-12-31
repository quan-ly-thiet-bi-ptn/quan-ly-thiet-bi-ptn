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

// Ô trống nhưng vẫn có viền / nền.
const blank = (ref, style) => `<c r="${ref}" s="${style}"/>`;

// Kiểu ô thêm từ Đợt 6 (chỉ số nối tiếp 8 kiểu cũ, xem STYLES): bảng Times New Roman 10,5, nền theo dòng, số có định dạng.
const FILLS = [null, 'FDE2E1', 'FFF2CC']; // đỏ nhạt, vàng nhạt
const NUM_FMTS = { '0.0': 164 };
const X = { head: 17, totalLabel: 18, totalText: 19, totalNum: 20, title16: 21, italic: 22, note: 23, infoLabel: 24, infoValue: 25 };
function bodyStyle(col, fill) {
  const f = FILLS.indexOf(fill || null);
  if (f < 0) throw new Error(`Màu nền chưa khai trong FILLS: ${fill}`);
  if (col.numFmt && !NUM_FMTS[col.numFmt]) throw new Error(`Định dạng số chưa khai trong NUM_FMTS: ${col.numFmt}`);
  return 8 + f * 3 + (col.numFmt ? 2 : col.left ? 1 : 0);
}

// Số hàng chữ khi xuống dòng trong ô rộng w ký tự (ngắt ở dấu cách và gạch nối như Excel).
function wrapLines(text, w) {
  return String(text).split('\n').reduce((n, part) => {
    let lines = 1, used = 0;
    for (const word of part.match(/[^\s-]*-|[^\s-]+\s*|\s+/g) || []) {
      const len = word.trimEnd().length;
      if (used && used + len > w) { lines += 1; used = 0; }
      if (len > w) lines += Math.ceil(len / w) - 1;
      used = len > w ? len % w : used + word.length;
    }
    return n + lines;
  }, 0);
}
// Chiều cao tự giãn của Excel cắt mất chân chữ khi in, nên bảng kiểu 'log' ghi sẵn chiều cao từng dòng.
const rowHeight = (values, columns, min) => ` ht="${Math.max(min, ...values.map((v, i) => (v === null || v === undefined || v === '' ? 1 : wrapLines(v, columns[i].width || 14)) * 14 + 5))}" customHeight="1"`;

const infoRows = (form) => Math.ceil((form.info || []).length / 2);
// Số dòng nằm trên hàng tiêu đề bảng + 1. Dùng cho cả nội dung trang và vùng lặp khi in.
function headRow(form) {
  const org = Math.max(form.left.length, form.right.length), sub = (form.subtitle || []).length, info = infoRows(form);
  return (org ? org + 1 : 0) + 1 + sub + (form.lines || []).length + (info ? info + 1 : 0) + (sub || info ? 1 : 0) + (form.groups ? 1 : 0) + 1;
}

// Trang theo biểu mẫu giấy: tiêu đề đơn vị / quốc hiệu, tên biểu mẫu, bảng, chỗ ký, mã biểu mẫu; in ngang vừa bề rộng A4.
// sheet.form = { left: [...], right: [...], title, code, footnote?, signs?: [{ title, name }] }
// Không bắt buộc: form.look = 'log' (chữ Times New Roman, viền đen), form.titleSize = 16, form.subtitle = [dòng], form.info = [[nhãn, giá trị]],
//   form.portrait (A4 dọc), form.lines = [dòng chữ căn trái dưới subtitle], form.groups = [tiêu đề gộp theo cột | null] (hàng tiêu đề 2 tầng), form.after = [dòng dưới bảng];
//   sheet.merges = [[cột, dòng đầu, dòng cuối]] gộp dọc trong bảng;
//   form.footerLeft, form.autoFilter, form.emptyText; columns[i].numFmt ('0.0');
//   sheet.rowFills[i] = màu cả dòng, hoặc mảng màu theo cột; sheet.totalRow = { label, col, text } (col: cột cộng bằng công thức SUM).
function formSheetXml(sheet) {
  const { form, columns } = sheet;
  const nCol = columns.length;
  const log = form.look === 'log', rowFills = sheet.rowFills || [];
  const width = (i) => columns[i].width || 14;
  const widthOf = (from, to) => { let w = 0; for (let i = from; i <= to; i += 1) w += width(i); return w; };
  // Chia đôi theo BỀ RỘNG cột (không theo số cột) để tên đơn vị không bị cắt.
  const total = columns.reduce((t, c) => t + (c.width || 14), 0);
  let half = 1;
  for (let w = columns[0].width || 14; half < nCol - 1 && w + (columns[half].width || 14) / 2 < total / 2; half += 1) w += columns[half].width || 14;
  const rows = [];
  const merges = [];
  let r = 0;
  const put = (cells, opts = '') => { r += 1; rows.push(`<row r="${r}"${opts}>${cells.join('')}</row>`); return r; };
  const span = (from, to) => { if (to > from) merges.push(`${colName(from)}${r}:${colName(to)}${r}`); };
  const pair = (a, b, style, styleB = style) => {
    const n = r + 1;
    put([cell(`${colName(0)}${n}`, a, style), cell(`${colName(half)}${n}`, b, styleB)]);
    span(0, half - 1); span(half, nCol - 1);
  };
  // Ô gộp không tự giãn chiều cao trong Excel nên phải tính sẵn.
  const tall = (text, w, min = 1) => ` ht="${Math.max(min, Math.ceil(String(text).length / w)) * 14 + 4}" customHeight="1"`;
  const lines = Math.max(form.left.length, form.right.length);
  for (let i = 0; i < lines; i += 1) {
    if (log) pair(form.left[i], form.right[i], i ? 7 : 4, i < 2 ? 7 : X.italic); else pair(form.left[i], form.right[i], 4);
  }
  if (lines) put([]);
  put([cell(`A${r + 1}`, form.title, form.titleSize === 16 ? X.title16 : 3)], ' ht="26" customHeight="1"'); span(0, nCol - 1);
  (form.subtitle || []).forEach((t) => { put([cell(`A${r + 1}`, t, X.italic)], tall(t, total)); span(0, nCol - 1); });
  (form.lines || []).forEach((t) => { put([cell(`A${r + 1}`, t, X.infoValue)], tall(t, total * 1.05)); span(0, nCol - 1); });
  if (infoRows(form)) {
    put([]);
    const block = (item, from, to) => {
      if (!item) return [];
      const n = r + 1;
      let k = from;
      while (k < to - 1 && widthOf(from, k) < 24) k += 1;
      return [[from, k, item[0], X.infoLabel], [k + 1, to, item[1], X.infoValue]].map(([a, b, v, st]) => {
        if (b > a) merges.push(`${colName(a)}${n}:${colName(b)}${n}`);
        return cell(`${colName(a)}${n}`, v, st);
      });
    };
    for (let i = 0; i < form.info.length; i += 2) {
      const longest = Math.max(...form.info.slice(i, i + 2).map((x) => String(x[1] || '').length));
      put([...block(form.info[i], 0, half - 1), ...block(form.info[i + 1], half, nCol - 1)], tall('x'.repeat(longest), Math.max(10, total / 2 - 34)));
    }
  }
  if ((form.subtitle || []).length || infoRows(form)) put([]);
  const groups = form.groups;
  if (groups) {
    const n = r + 1;
    put(columns.map((c, i) => (groups[i] && groups[i] === groups[i - 1] ? blank(`${colName(i)}${n}`, X.head) : cell(`${colName(i)}${n}`, groups[i] || c.header, X.head))), ' ht="32" customHeight="1"');
    for (let i = 0; i < nCol; i += 1) {
      if (!groups[i]) merges.push(`${colName(i)}${n}:${colName(i)}${n + 1}`);
      else if (groups[i] !== groups[i - 1]) { let j = i; while (groups[j + 1] === groups[i]) j += 1; if (j > i) merges.push(`${colName(i)}${n}:${colName(j)}${n}`); }
    }
  }
  const head = put(columns.map((c, i) => cell(`${colName(i)}${r + 1}`, c.sub ? `${c.header}\n${c.sub}` : c.header, log ? X.head : 1)), log ? rowHeight(columns.map((c) => (c.sub ? `${c.header}\n${c.sub}` : c.header)), columns, 34) : '');
  sheet.rows.forEach((row, ri) => {
    const n = r + 1, fills = rowFills[ri];
    put(row.map((v, i) => {
      const ref = `${colName(i)}${n}`, c = columns[i], fill = Array.isArray(fills) ? fills[i] : fills, empty = v === '' || v === null || v === undefined;
      if (!log && !fill && !c.numFmt) return cell(ref, empty ? ' ' : v, c.left ? 2 : 5);
      return empty ? blank(ref, bodyStyle(c, fill)) : cell(ref, v, bodyStyle(c, fill));
    }), log ? rowHeight(row, columns, 20) : '');
  });
  (sheet.merges || []).forEach(([c, a, b]) => { if (b > a) merges.push(`${colName(c)}${head + 1 + a}:${colName(c)}${head + 1 + b}`); });
  if (!sheet.rows.length && form.emptyText) {
    const n = r + 1, st = bodyStyle({}, null);
    put(columns.map((c, i) => (i ? blank(`${colName(i)}${n}`, st) : cell(`A${n}`, form.emptyText, st))), ' ht="24" customHeight="1"'); span(0, nCol - 1);
  }
  const lastData = r;
  // Excel tự nới vùng lọc xuống các dòng liền kề: chừa một dòng trống mảnh để lọc, sắp xếp không đụng dòng tổng.
  if (form.autoFilter) put([], ' ht="4" customHeight="1"');
  if (sheet.totalRow) {
    const { label, col, text } = sheet.totalRow, n = r + 1, L = colName(col);
    const sum = sheet.rows.reduce((t, row) => t + (typeof row[col] === 'number' ? row[col] : 0), 0);
    put(columns.map((c, i) => {
      const ref = `${colName(i)}${n}`;
      if (i === col) return `<c r="${ref}" s="${X.totalNum}"><f>SUM(${L}${head + 1}:${L}${Math.max(lastData, head + 1)})</f><v>${Math.round(sum * 1e6) / 1e6}</v></c>`;
      if (i === 0) return cell(ref, label, X.totalLabel);
      if (i === col + 1) return cell(ref, text, X.totalText);
      return blank(ref, i < col ? X.totalLabel : X.totalText);
    }), tall(text || '', widthOf(Math.min(col + 1, nCol - 1), nCol - 1)));
    span(0, col - 1); span(col + 1, nCol - 1);
  }
  (form.after || []).forEach((t, i) => { if (!i) put([], ' ht="6" customHeight="1"'); put([cell(`A${r + 1}`, t, X.infoValue)], tall(t, total * 1.05)); span(0, nCol - 1); });
  if (form.footnote) { put([cell(`A${r + 1}`, form.footnote, log ? X.note : 6)], log ? tall(form.footnote, total) : ''); span(0, nCol - 1); }
  if (form.signs) {
    put([]);
    pair(form.signs[0].title, form.signs[1].title, 7);
    put([]); put([]); put([]);
    pair(form.signs[0].name, form.signs[1].name, 4);
  }
  const cols = columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('');
  const footer = form.footerLeft ? form.footerLeft.replace(/&/g, '&&') : form.code || '';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
    + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${cols}</cols><sheetData>${rows.join('')}</sheetData>`
    + (form.autoFilter ? `<autoFilter ref="${filterRange(sheet)}"/>` : '')
    + (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
    + '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.2" footer="0.3"/>'
    + `<pageSetup paperSize="9" orientation="${form.portrait ? 'portrait' : 'landscape'}" fitToWidth="1" fitToHeight="0"/>`
    + `<headerFooter><oddFooter>&amp;L${esc(footer)}&amp;RTrang &amp;P/&amp;N</oddFooter></headerFooter>`
    + '</worksheet>';
}
// Vùng lọc của trang biểu mẫu: hàng tiêu đề và các dòng dữ liệu, không gồm dòng tổng.
function filterRange(sheet, abs = '') {
  const head = headRow(sheet.form), last = head + Math.max(1, sheet.rows.length);
  return `${abs}A${abs}${head}:${abs}${colName(sheet.columns.length - 1)}${abs}${last}`;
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

const times = (size, mark = '') => `<font>${mark}<sz val="${size}"/><name val="Times New Roman"/></font>`;
const xf = (font, fill, border, align, numFmt = 0) => `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment ${align}/></xf>`;
const MID = 'horizontal="center" vertical="center" wrapText="1"', LEFT = 'horizontal="left" vertical="center" wrapText="1"';
// Nối sau 8 kiểu cũ, đúng thứ tự của bodyStyle (8–16) và X (17–25).
const NEW_XFS = [
  ...[0, 4, 5].flatMap((fill) => [xf(6, fill, 2, MID), xf(6, fill, 2, LEFT), xf(6, fill, 2, MID, 164)]),
  xf(7, 3, 2, MID), xf(7, 6, 2, 'horizontal="right" vertical="center"'), xf(7, 6, 2, LEFT), xf(7, 6, 2, MID, 164),
  xf(5, 0, 0, MID), xf(9, 0, 0, MID), xf(8, 0, 0, LEFT), xf(7, 0, 0, LEFT), xf(6, 0, 0, LEFT),
];
const STYLES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
  + '<numFmts count="1"><numFmt numFmtId="164" formatCode="0.0"/></numFmts>'
  + '<fonts count="10"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>'
  + '<font><b/><sz val="14"/><name val="Times New Roman"/></font><font><sz val="11"/><name val="Times New Roman"/></font><font><b/><sz val="11"/><name val="Times New Roman"/></font>'
  + `${times(16, '<b/>')}${times(10.5)}${times(10.5, '<b/>')}${times(10, '<i/>')}${times(11, '<i/>')}</fonts>`
  + '<fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>'
  + '<fill><patternFill patternType="solid"><fgColor rgb="FFE0E7FF"/><bgColor indexed="64"/></patternFill></fill>'
  + `${['E7ECF5', 'FDE2E1', 'FFF2CC', 'F2F2F2'].map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>`
  + '<borders count="3"><border/><border><left style="thin"><color rgb="FFCBD5E1"/></left><right style="thin"><color rgb="FFCBD5E1"/></right>'
  + '<top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="thin"><color rgb="FFCBD5E1"/></bottom></border>'
  + `<border>${['left', 'right', 'top', 'bottom'].map((k) => `<${k} style="thin"><color rgb="FF000000"/></${k}>`).join('')}</border></borders>`
  + '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
  + `<cellXfs count="${8 + NEW_XFS.length}">`
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
  + '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center" shrinkToFit="1"/></xf>'
  + '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>'
  + '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>'
  + '<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>'
  + `${NEW_XFS.join('')}</cellXfs></styleSheet>`;

// Bảng lọc (danh sách thô) → vùng lọc tự động; trang biểu mẫu → lặp hàng tiêu đề khi in.
function definedNames(sheets, safeName) {
  const names = sheets.map((s, i) => {
    const q = `'${esc(safeName(s.name, i))}'!`;
    if (s.form) {
      const head = headRow(s.form);
      return (s.form.autoFilter ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${q}${filterRange(s, '$')}</definedName>` : '')
        + `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${q}$${s.form.groups ? head - 1 : head}:$${head}</definedName>`;
    }
    return `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${q}$A$1:$${colName(Math.max(0, s.columns.length - 1))}$${s.rows.length + 1}</definedName>`;
  });
  return `<definedNames>${names.join('')}</definedNames>`;
}

// Phần đầu biểu mẫu: tên đơn vị (trang Cấu hình) bên trái, quốc hiệu và ngày bên phải.
const orgHead = (pr, dateText) => ({ left: [pr.org_line1, pr.org_line2], right: ['CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 'Độc lập – Tự do – Hạnh phúc', `${pr.place}, ngày ${dateText}`] });

// Bảng biểu mẫu (src/reports.js) → tệp Excel có tiêu đề đơn vị lấy từ trang Cấu hình.
function sendFormXlsx(res, filename, table, { pr, dateText, signs }) {
  sendXlsx(res, filename, [{
    name: table.formCode, columns: table.columns, rows: table.rows,
    form: { ...orgHead(pr, dateText), title: table.title, code: table.formCode, footnote: table.footnote, signs },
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

module.exports = { buildXlsx, orgHead, sendXlsx, sendFormXlsx, sendCsv };

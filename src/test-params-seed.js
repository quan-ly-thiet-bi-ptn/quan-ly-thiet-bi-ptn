'use strict';
// Bảng ĐỀ XUẤT chỉ tiêu – thiết bị (28/12/2026), lập từ mục đích sử dụng trên hồ sơ, điểm nhiệt độ kiểm tra (D6.2) và các HD A21, B21, C21.
// Chỉ dùng để gợi ý trên trang Chỉ tiêu thử nghiệm: quản trị viên sửa dấu chọn rồi mới áp dụng.
const G = { C: 'Cao su cốm', L: 'Latex ly tâm', N: 'Nước thải' };
const ONLY_SHARED = 'Chưa thấy thiết bị riêng trong danh sách, chỉ dùng thiết bị dùng chung.';
module.exports = [
  { name: 'Thiết bị dùng chung', group: 'Dùng chung', shared: true, eq: ['128/TB', '145/TB', '163/TB', '85/TB', '87/TB', '158/TB', '176/TB', '73/TB', '115/TB', '134/TB', '151/TB', '166/TB', '32/TB', '174-1', '174-2', '174-3', 'L 1', 'L 2'],
    note: 'Cân, máy cất nước, nén khí, rửa siêu âm, tủ sấy dụng cụ, nhiệt ẩm kế, đồng hồ bấm giây. Cân nào dành riêng cho một chỉ tiêu thì bỏ chọn ở đây.' },
  { name: 'Soạn mẫu cao su cốm', group: G.C, eq: ['131/TB', '169/TB', '173/TB'], note: '3 máy cán.' },
  { name: 'Tạp chất', group: G.C, eq: ['B1', 'B2', 'B3', '08/TB', '37/TB'], note: 'Bếp hồng ngoại; tủ sấy kiểm tra ở 100 °C.' },
  { name: 'Hàm lượng tro', group: G.C, eq: ['149/TB', '164/TB', '95/TB'], note: 'Lò nung 550 °C.' },
  { name: 'Chất bay hơi', group: G.C, eq: ['84/TB', '38/TB', '161/TB'], note: 'Tủ sấy kiểm tra ở 105 °C.' },
  { name: 'Hàm lượng Nitơ', group: G.C, eq: ['157/TB', '156/TB'], note: 'Bộ công phá đạm cốm, máy chưng cất.' },
  { name: 'Độ dẻo P0, PRI', group: G.C, eq: ['155/TB', '160/TB', '162/TB', '172/TB', '90/TB', '92/TB', '89/TB', '154/TB', '167/TB', '177/TB'], note: '6 máy đo độ dẻo, 4 tủ sấy 140 °C.' },
  { name: 'Màu', group: G.C, eq: ['29/TB', '42/TB', '178/TB'], note: 'Máy ép so màu.' },
  { name: 'Độ nhớt Mooney', group: G.C, eq: ['57/TB', '133/TB', '148/TB', '159/TB', '171/TB'] },
  { name: 'Lưu hoá', group: G.C, eq: ['130/TB'] },
  { name: 'TSC', group: G.L, eq: ['38/TB', '161/TB'], note: 'Tủ sấy 70 °C và 105 °C.' },
  { name: 'DRC', group: G.L, eq: ['38/TB', '161/TB'], note: 'Tủ sấy 70 °C.' },
  { name: 'Độ kiềm (NH₃) latex', group: G.L, eq: [], note: ONLY_SHARED },
  { name: 'Độ ổn định cơ học (MST)', group: G.L, eq: ['66/TB', '150/TB', '175/TB'] },
  { name: 'VFA', group: G.L, eq: [], note: ONLY_SHARED },
  { name: 'KOH', group: G.L, eq: ['170/TB'], note: 'Máy đo pH: cần PTN xác nhận.' },
  { name: 'pH latex', group: G.L, eq: ['170/TB'] },
  { name: 'Chất đông kết', group: G.L, eq: [], note: ONLY_SHARED },
  { name: 'Cặn', group: G.L, eq: ['63/TB'], note: 'Máy ly tâm: cần PTN xác nhận.' },
  { name: 'H₃BO₃', group: G.L, eq: [], note: ONLY_SHARED },
  { name: 'Độ nhớt latex', group: G.L, eq: ['62/TB'] },
  { name: 'Sức căng bề mặt', group: G.L, eq: [], note: ONLY_SHARED },
  { name: 'COD', group: G.N, eq: ['98/TB', '141/TB', '142/TB'] },
  { name: 'BOD', group: G.N, eq: ['143/TB'] },
  { name: 'Amoni (NH₃) nước thải', group: G.N, eq: [], note: 'HD C21-04 không ghi mã thiết bị: cần PTN chọn.' },
  { name: 'Nitơ tổng', group: G.N, eq: ['110/TB', '156/TB'], note: 'Theo HD C21-05.' },
  { name: 'Photpho tổng', group: G.N, eq: ['142/TB'], note: 'Máy AL800 theo HD C21-06; bộ phá mẫu cần PTN chọn.' },
  { name: 'TSS', group: G.N, eq: ['165/TB', '109/TB-A', '109/TB-B', '147/TB'], note: 'Tủ sấy 105 ± 2 °C, bơm chân không.' },
  { name: 'pH nước thải', group: G.N, eq: ['170/TB'] },
  { name: 'Lưu mẫu nước thải', group: G.N, eq: ['118/TB'] },
];

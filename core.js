(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.GenkinCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = 2;
  const LEGACY_TYPES = ['開始残高', '補充', '支出', '残高合わせ'];
  const HEADERS = ['ID', '日付', '種類', '科目', '内容', '金額', '残高'];
  const DEFAULT_ACCOUNTS = ['食費', '日用品', '趣味・娯楽', '交際費', '交通費', '衣服・美容', '健康・医療', '自動車', '教養・教育', '特別な支出', 'その他'];
  const fail = message => { throw new Error(message); };
  function localDate(date = new Date()) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }
  function validDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    if (y < 1 || m < 1 || m > 12 || d < 1) return false;
    const days = [31, y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return d <= days[m - 1];
  }
  function integer(value, label = '金額') {
    if (typeof value === 'string') {
      if (!/^-?\d+$/.test(value)) fail(`${label}は整数で入力してください。`);
      value = Number(value);
    }
    if (!Number.isSafeInteger(value)) fail(`${label}は安全に扱える範囲の整数にしてください。`);
    return value;
  }
  function sortRecords(records) {
    return [...records].sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      if (a.type === '開始残高' && b.type !== '開始残高') return -1;
      if (b.type === '開始残高' && a.type !== '開始残高') return 1;
      if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }
  function effect(record) { return record.type === '支出' ? -record.amount : record.amount; }
  function ledger(records) {
    let balance = 0;
    return sortRecords(records).map(record => {
      balance += effect(record);
      integer(balance, '残高');
      return { ...record, balance };
    });
  }
  function validateLegacyRecords(records, allowEmpty = false) {
    if (!Array.isArray(records)) fail('記録の形式が不正です。');
    if (allowEmpty && records.length === 0) return records;
    const ids = new Set();
    let opening;
    for (const r of records) {
      if (!r || typeof r !== 'object') fail('記録の形式が不正です。');
      if (typeof r.id !== 'string' || !r.id.trim() || ids.has(r.id)) fail('ID が空、または重複しています。');
      ids.add(r.id);
      if (!validDate(r.date)) fail('日付が不正です。');
      if (!LEGACY_TYPES.includes(r.type)) fail('種類が不正です。');
      if (typeof r.account !== 'string' || typeof r.memo !== 'string') fail('科目・内容の形式が不正です。');
      if (typeof r.amount !== 'number') fail('金額の形式が不正です。');
      integer(r.amount);
      if (r.type === '開始残高' && r.amount < 0) fail('開始残高は0円以上にしてください。');
      if (['補充', '支出'].includes(r.type) && r.amount <= 0) fail('補充・支出は1円以上にしてください。');
      if (r.type === '残高合わせ' && r.amount === 0) fail('差額0円の残高合わせは記録できません。');
      if (r.type === '支出' && !r.account.trim()) fail('支出には科目が必要です。');
      if (r.type !== '支出' && r.account !== '') fail('支出以外の科目は空欄にしてください。');
      if (!Number.isSafeInteger(r.createdAt) || r.createdAt < 0) fail('作成順の形式が不正です。');
      if (r.type === '開始残高') {
        if (opening) fail('開始残高は1件だけ必要です。');
        opening = r;
      }
    }
    if (!opening) fail('開始残高が必要です。');
    if (records.some(r => r.date < opening.date)) fail('開始残高より前の日付の記録は保存できません。');
    ledger(records);
    return records;
  }
  function initialState() {
    return { version: VERSION, records: [], accounts: [...DEFAULT_ACCOUNTS], lastExportAt: null };
  }
  function validateLegacyState(state) {
    if (!state || state.version !== 1) fail('保存データの版番号に対応していません。');
    validateLegacyRecords(state.records, true);
    if (!Array.isArray(state.accounts) || state.accounts.some(a => typeof a !== 'string' || !a.trim()) || new Set(state.accounts).size !== state.accounts.length) fail('科目データが不正です。');
    if (state.lastExportAt !== null && (typeof state.lastExportAt !== 'string' || !Number.isFinite(Date.parse(state.lastExportAt)))) fail('書き出し日時が不正です。');
    return state;
  }
  function validateRecords(records) {
    if (!Array.isArray(records)) fail('記録の形式が不正です。');
    const ids = new Set();
    for (const r of records) {
      if (!r || typeof r !== 'object') fail('記録の形式が不正です。');
      if (typeof r.id !== 'string' || !r.id.trim() || ids.has(r.id)) fail('ID が空、または重複しています。');
      ids.add(r.id);
      if (!validDate(r.date)) fail('日付が不正です。');
      if (r.type !== '支出') fail('種類は支出だけにしてください。');
      if (typeof r.account !== 'string' || !r.account.trim() || typeof r.memo !== 'string') fail('科目・内容の形式が不正です。');
      if (typeof r.amount !== 'number') fail('金額の形式が不正です。');
      integer(r.amount);
      if (r.amount <= 0) fail('支出は1円以上にしてください。');
      if (!Number.isSafeInteger(r.createdAt) || r.createdAt < 0) fail('作成順の形式が不正です。');
    }
    return records;
  }
  function validateState(state) {
    if (!state || state.version !== VERSION) fail('保存データの版番号に対応していません。');
    validateRecords(state.records);
    if (!Array.isArray(state.accounts) || state.accounts.some(a => typeof a !== 'string' || !a.trim()) || new Set(state.accounts).size !== state.accounts.length) fail('科目データが不正です。');
    if (state.lastExportAt !== null && (typeof state.lastExportAt !== 'string' || !Number.isFinite(Date.parse(state.lastExportAt)))) fail('書き出し日時が不正です。');
    return state;
  }
  function migrateV1(old) {
    validateLegacyState(old);
    const records = old.records.filter(r => r.type === '支出').map(r => ({ ...r }));
    return { state: validateState({ version: VERSION, records, accounts: [...old.accounts], lastExportAt: null }), omittedCount: old.records.length - records.length };
  }
  function expenseTotal(records, month) {
    return records.filter(r => month === undefined || r.date.slice(0, 7) === month).reduce((sum, r) => sum + BigInt(r.amount), 0n);
  }
  function csvCell(value) {
    const s = String(value);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  function exportCSV(records) {
    validateRecords(records);
    if (!records.length) fail('記録が0件のため、CSV は書き出しませんでした。');
    const rows = [HEADERS, ...sortRecords(records).map(r => [r.id, r.date.replace(/-/g, '/'), '支出', r.account, r.memo, r.amount, ''])];
    return '\uFEFF' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  function parseCSV(text) {
    if (typeof text !== 'string') fail('CSV は文字列で指定してください。');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    const rows = [];
    let cells = [], cell = '', mode = 'start', line = 1, startLine = 1;
    function finishCell() { cells.push(cell); cell = ''; mode = 'start'; }
    function finishRow() { finishCell(); rows.push({ cells, line: startLine }); cells = []; }
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (mode === 'quoted') {
        if (ch === '"') {
          if (text[i + 1] === '"') { cell += '"'; i++; }
          else mode = 'closed';
        } else {
          cell += ch;
          if (ch === '\n' || (ch === '\r' && text[i + 1] !== '\n')) line++;
        }
      } else if (ch === ',') finishCell();
      else if (ch === '\r' || ch === '\n') {
        finishRow();
        if (ch === '\r' && text[i + 1] === '\n') i++;
        line++; startLine = line;
      } else if (ch === '"' && mode === 'start') mode = 'quoted';
      else {
        if (ch === '"' || mode === 'closed') fail(`${line}行目：引用符の形式が不正です。`);
        cell += ch; mode = 'plain';
      }
    }
    if (mode === 'quoted') fail(`${startLine}行目：引用符が閉じていません。`);
    if (cell !== '' || cells.length || mode !== 'start') finishRow();
    return rows;
  }
  function importCSV(text) {
    const rows = parseCSV(text);
    if (!rows.length || rows[0].cells.length !== HEADERS.length || rows[0].cells.some((v, i) => v !== HEADERS[i])) fail('1行目：見出しが一致しません。');
    const records = [], ids = new Set();
    let opening = null, running = 0;
    const legacy = rows[1]?.cells[6] !== '';
    for (let i = 1; i < rows.length; i++) {
      const { cells, line } = rows[i];
      try {
        if (cells.length !== 7) fail('列数が7列ではありません。');
        const [id, rawDate, type, account, memo, rawAmount, rawBalance] = cells;
        if ((rawBalance !== '') !== legacy) fail('残高の空欄と値が混在しています。');
        if (!/^\d{4}\/\d{2}\/\d{2}$/.test(rawDate)) fail('日付は YYYY/MM/DD にしてください。');
        if (!id.trim() || ids.has(id)) fail('ID が空、または重複しています。');
        ids.add(id);
        const r = { id, date: rawDate.replace(/\//g, '-'), type, account, memo, amount: integer(rawAmount), createdAt: i };
        if (legacy) {
          // 旧形式は全種類・開始残高・計算結果を従来の規則で検査する。
          const fake = { id: '__validation__' + id, date: r.date, type: '開始残高', account: '', memo: '', amount: 0, createdAt: 0 };
          validateLegacyRecords(r.type === '開始残高' ? [r] : [fake, r]);
          if (r.type === '開始残高') {
            if (opening) fail('開始残高が複数あります。');
            if (records.length) fail('開始残高は最初の記録にしてください。');
            opening = r;
          }
          running += effect(r);
          integer(running, '残高');
          if (integer(rawBalance, '残高') !== running) fail('残高が計算結果と一致しません。');
        } else validateRecords([r]);
        if (records.length && r.date < records[records.length - 1].date) fail('日付が昇順ではありません。');
        records.push(r);
      } catch (e) { fail(`${line}行目：${e.message}`); }
    }
    if (legacy && !opening) fail(`${rows[1]?.line || 2}行目：開始残高がありません。`);
    if (legacy) validateLegacyRecords(records);
    const expenses = records.filter(r => r.type === '支出');
    if (!expenses.length) fail(`${rows[1]?.line || 2}行目：支出が0件のため復元できません。`);
    return { records: expenses, count: expenses.length, total: expenseTotal(expenses), omittedCount: records.length - expenses.length };
  }
  function filename(date = new Date()) {
    const day = localDate(date).replace(/-/g, '');
    const time = [date.getHours(), date.getMinutes(), date.getSeconds()].map(n => String(n).padStart(2, '0')).join('');
    return `genkin_${day}_${time}.csv`;
  }
  return { VERSION, HEADERS, DEFAULT_ACCOUNTS, localDate, validDate, integer, sortRecords, validateRecords, initialState, validateState, validateLegacyState, migrateV1, expenseTotal, exportCSV, parseCSV, importCSV, filename };
});

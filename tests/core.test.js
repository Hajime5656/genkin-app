'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../core.js');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const opening = (extra = {}) => ({ id: 'opening', date: '2024-02-01', type: '開始残高', account: '', memo: '', amount: 10000, createdAt: 20, ...extra });
const expense = (extra = {}) => ({ id: 'expense', date: '2024-02-02', type: '支出', account: '食費', memo: '架空の昼食', amount: 800, createdAt: 21, ...extra });
const replenish = (extra = {}) => ({ id: 'replenish', date: '2024-02-03', type: '補充', account: '', memo: '', amount: 2000, createdAt: 22, ...extra });
const csv = rows => '\uFEFF' + [C.HEADERS.join(','), ...rows].join('\r\n') + '\r\n';
const startRow = 'opening,2024/02/01,開始残高,,,10000,10000';
const legacyState = records => ({ ...C.initialState(), version: 1, records });
const validateLegacy = records => C.validateLegacyState(legacyState(records));
test('支出だけを保存し、開始残高なし・0件を許可', () => {
  C.validateRecords([]); C.validateRecords([expense()]);
  for (const r of [opening(), replenish(), expense({ type: '残高合わせ' })]) assert.throws(() => C.validateRecords([r]));
});
test('日付・作成順・ID順で安定し元配列を変えない', () => {
  const data = [expense({ id: 'b', createdAt: 2 }), expense({ id: 'a', createdAt: 1 }), expense({ id: 'c', date: '2024-01-01' })];
  assert.deepEqual(C.sortRecords(data).map(r => r.id), ['c', 'a', 'b']); assert.equal(data[0].id, 'b');
  assert.deepEqual(C.sortRecords([expense({ id: 'b' }), expense({ id: 'a' })]).map(r => r.id), ['a', 'b']);
});
test('支出の金額・日付・ID・科目・内容・作成順を検査', () => {
  for (const change of [{ amount: 0 }, { amount: -1 }, { amount: 1.5 }, { amount: '1' }, { amount: Number.MAX_SAFE_INTEGER + 1 }, { date: '2024-02-30' }, { id: '' }, { account: ' ' }, { memo: null }, { createdAt: -1 }, { createdAt: 1.5 }]) assert.throws(() => C.validateRecords([expense(change)]));
  assert.throws(() => C.validateRecords([expense(), expense()]));
  assert.throws(() => C.validateRecords([null])); assert.throws(() => C.validateRecords({}));
});
test('v1引きつぎは全項目・科目を保持し、未書き出しにする', () => {
  const old = { ...legacyState([opening(), expense(), replenish(), replenish({ id: 'a', type: '残高合わせ', amount: -200 })]), lastExportAt: '2024-02-01T00:00:00Z' };
  const before = JSON.stringify(old), migrated = C.migrateV1(old);
  assert.deepEqual(migrated.state.records, [expense()]); assert.deepEqual(migrated.state.accounts, old.accounts);
  assert.equal(migrated.omittedCount, 3); assert.equal(migrated.state.lastExportAt, null); assert.equal(JSON.stringify(old), before);
});
test('旧保存形式の開始残高0円・負残高を許可、旧規則違反は拒否', () => {
  validateLegacy([opening({ amount: 0 }), expense()]); validateLegacy([]);
  for (const records of [[expense()], [opening(), opening({ id: 'o' })], [opening({ amount: -1 })], [opening(), expense({ date: '2024-01-31' })], [opening({ date: '2024-02-03' }), expense()]]) assert.throws(() => validateLegacy(records));
  for (const type of ['支出', '補充', '残高合わせ']) assert.throws(() => validateLegacy([opening(), expense({ type, account: type === '支出' ? '食費' : '', amount: 0 })]));
  for (const r of [expense({ amount: -1 }), replenish({ amount: -1 }), expense({ account: ' ' }), replenish({ account: '食費' })]) assert.throws(() => validateLegacy([opening(), r]));
});
test('今月だけを集計し月境界・年境界・安全整数超過の合計を扱う', () => {
  const data = [expense({ date: '2023-12-31' }), expense({ id: 'j', date: '2024-01-01', amount: 3 }), expense({ id: 'f', date: '2024-02-01', amount: 4 })];
  assert.equal(C.expenseTotal(data, '2024-01'), 3n); assert.equal(C.expenseTotal(data, '2024-02'), 4n); assert.equal(C.expenseTotal([], '2024-02'), 0n);
  assert.equal(C.expenseTotal([expense({ amount: Number.MAX_SAFE_INTEGER }), expense()]), BigInt(Number.MAX_SAFE_INTEGER) + 800n);
});
test('0件の書き出しを拒否', () => assert.throws(() => C.exportCSV([]), /0件/));
test('旧CSVを全行検査後、支出だけ復元し省いた件数を返す', () => {
  const result = C.importCSV(csv([startRow, 'e,2024/02/02,支出,食費,,800,9200', 'r,2024/02/03,補充,,,2000,11200', 'a,2024/02/04,残高合わせ,,,-200,11000']));
  assert.equal(result.count, 1); assert.equal(result.total, 800n); assert.equal(result.omittedCount, 3); assert.equal(result.records[0].id, 'e');
});
test('金額は安全な整数のみ', () => {
  for (const value of ['', '1.2', '1,000', '1e3', '１２', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => C.integer(value));
  assert.equal(C.integer('0010'), 10);
});
test('計算中の安全整数範囲超過を拒否', () => assert.throws(() => validateLegacy([opening({ amount: Number.MAX_SAFE_INTEGER }), replenish()])));
test('うるう日を検査', () => { assert.equal(C.validDate('2024-02-29'), true); assert.equal(C.validDate('2000-02-29'), true); assert.equal(C.validDate('1900-02-29'), false); });
test('存在しない日付・形式を拒否', () => {
  for (const value of ['2023-02-29', '2024-04-31', '2024-00-01', '2024-13-01', '2024-01-00', '0000-01-01', '2024-2-01', 'x', null]) assert.equal(C.validDate(value), false, String(value));
});
test('端末の年月日・時刻を使う（日付の UTC 変換をしない）', () => {
  const local = { getFullYear: () => 2024, getMonth: () => 0, getDate: () => 2, getHours: () => 0, getMinutes: () => 3, getSeconds: () => 4, toISOString: () => { throw Error('UTC を使わない'); } };
  assert.equal(C.localDate(local), '2024-01-02'); assert.equal(C.filename(local), 'genkin_20240102_000304.csv');
});
test('CSV 往復：カンマ・引用符・CRLF・LF・絵文字・HTML風文字', () => {
  const data = [expense({ account: '食費,特別', memo: '架空の"品物"\r\n2行目\n🍙<script>alert(1)</script>' })];
  const text = C.exportCSV(data), imported = C.importCSV(text);
  assert.equal(imported.count, 1); assert.equal(imported.total, 800n); assert.equal(imported.omittedCount, 0);
  assert.equal(C.exportCSV(imported.records), text);
  assert.equal(imported.records[0].memo, data[0].memo);
});
test('CSV の BOM、CRLF、末尾改行、見出し、日付と整数', () => {
  const text = C.exportCSV([expense()]);
  assert.equal(text.charCodeAt(0), 0xfeff); assert.ok(text.endsWith('\r\n'));
  assert.ok(!/(^|[^\r])\n/.test(text)); assert.ok(text.includes('ID,日付,種類,科目,内容,金額,残高\r\n'));
  assert.ok(text.includes('2024/02/02,支出,食費,架空の昼食,800,\r\n'));
});
test('同日の順番は復元・再書き出し後も保持', () => {
  const data = [expense({ id: 'z', createdAt: 1 }), expense({ id: 'a', createdAt: 2 }), expense({ id: 'b', createdAt: 3 })];
  const imported = C.importCSV(C.exportCSV(data)); assert.deepEqual(C.sortRecords(imported.records).map(r => r.id), ['z', 'a', 'b']);
});
const badRows = [
  ['見出し', 'ID,日付\r\n', /1行目/],
  ['存在しない日付', csv([startRow, 'x,2024/02/30,支出,食費,,1,9999']), /3行目/],
  ['日付形式', csv([startRow.replace('2024/02/01', '2024-02-01')]), /2行目/],
  ['種類', csv([startRow, 'x,2024/02/02,謎,,,1,10001']), /3行目/],
  ['小数金額', csv([startRow, 'x,2024/02/02,支出,食費,,1.5,9998.5']), /3行目/],
  ['空金額', csv([startRow, 'x,2024/02/02,支出,食費,,,9999']), /3行目/],
  ['ID空', csv([startRow, ',2024/02/02,支出,食費,,1,9999']), /3行目/],
  ['ID重複', csv([startRow, 'opening,2024/02/02,支出,食費,,1,9999']), /3行目/],
  ['開始残高なし', csv(['x,2024/02/02,補充,,,1,1']), /2行目/],
  ['開始残高複数', csv([startRow, 'other,2024/02/02,開始残高,,,1,10001']), /3行目/],
  ['残高不一致', csv([startRow, 'x,2024/02/02,支出,食費,,1,9998']), /3行目/],
  ['列数', csv([startRow, 'x,2024/02/02,支出,食費,,1']), /3行目/],
  ['科目なし', csv([startRow, 'x,2024/02/02,支出,,,1,9999']), /3行目/],
  ['支出以外に科目', csv([startRow, 'x,2024/02/02,補充,食費,,1,10001']), /3行目/],
  ['開始前日付', csv([startRow, 'x,2024/01/31,補充,,,1,10001']), /3行目/],
  ['日付逆順', csv([startRow, 'x,2024/02/03,補充,,,1,10001', 'y,2024/02/02,補充,,,1,10002']), /4行目/],
  ['引用符途中', csv([startRow, 'x,2024/02/02,支出,食費,a"b,1,9999']), /3行目/],
  ['引用符閉じ忘れ', csv([startRow, 'x,2024/02/02,支出,食費,"a,1,9999']), /3行目/],
  ['引用符後の文字', csv([startRow, 'x,2024/02/02,支出,食費,"a"b,1,9999']), /3行目/],
  ['見出しのみ', csv([]), /2行目/],
  ['空の行', csv([startRow, '']), /3行目/],
];
for (const [name, text, pattern] of badRows) test('不正 CSV：' + name, () => assert.throws(() => C.importCSV(text), pattern));
test('引用符内の改行後は物理行番号で報告', () => assert.throws(() => C.importCSV(csv([startRow, 'x,2024/02/02,支出,食費,"a\r\nb",1,9999', 'y,2024/02/03,支出,食費,,1,0'])), /5行目/));
test('CSV 検査失敗は既存データを変えない', () => { const state = C.initialState(); state.records = [expense()]; const before = JSON.stringify(state); assert.throws(() => C.importCSV(csv([startRow, 'bad']))); assert.equal(JSON.stringify(state), before); });
test('BOMなし・末尾改行なし・LF形式も復元できる', () => assert.equal(C.importCSV(C.exportCSV([expense()]).slice(1).trimEnd().replace(/\r\n/g, '\n')).total, 800n));
test('保存の版・科目・日時・記録を検査', () => {
  const state = C.initialState(); assert.doesNotThrow(() => C.validateState(state));
  for (const change of [{ version: 99 }, { records: [opening()] }, { accounts: ['食費', '食費'] }, { accounts: [''] }, { lastExportAt: 'invalid' }]) assert.throws(() => C.validateState({ ...state, ...change }));
});
test('ブラウザー用の公開 API', () => { const sandbox = {}; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../core.js'), 'utf8'), sandbox); assert.equal(sandbox.GenkinCore.localDate(new Date(2024, 0, 2)), '2024-01-02'); });
test('マニフェスト・キャッシュ対象が存在し、アイコンが指定寸法の PNG', () => {
  const root = path.join(__dirname, '..'), manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
  for (const icon of manifest.icons) {
    const bytes = fs.readFileSync(path.join(root, icon.src)); assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a');
    const expected = Number(icon.sizes.split('x')[0]); assert.equal(bytes.readUInt32BE(16), expected); assert.equal(bytes.readUInt32BE(20), expected);
  }
  for (const file of ['index.html', 'style.css', 'core.js', 'app.js', 'sw.js']) assert.ok(fs.existsSync(path.join(root, file)));
  assert.equal(manifest.start_url, './'); assert.equal(manifest.scope, './');
});
test('オフラインキャッシュは自分の範囲だけ削除・参照', async () => {
  const handlers = {}, deleted = [], added = []; const scope = 'https://example.invalid/genkin-app/';
  const prefix = 'temochi-genkin:' + scope + ':';
  const cache = { addAll: async urls => added.push(...urls), match: async url => ({ cached: url }) };
  const sandbox = { URL, Request, self: { registration: { scope }, clients: { claim: async () => {} }, addEventListener: (name, fn) => handlers[name] = fn }, caches: { open: async () => cache, keys: async () => [prefix + 'v0', prefix + 'v1', prefix + 'v2', 'other-app-v1', 'temochi-genkin:https://example.invalid/other/:v0'], delete: async key => deleted.push(key) }, fetch: () => { throw Error('キャッシュで返す'); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8'), sandbox);
  let pending; const waitUntil = promise => pending = promise;
  handlers.install({ waitUntil }); await pending;
  assert.equal(added.length, 9); assert.ok(added.every(request => request.url.startsWith(scope) && request.cache === 'reload'));
  handlers.activate({ waitUntil }); await pending; assert.deepEqual(deleted, [prefix + 'v0', prefix + 'v1']);
  let response; handlers.fetch({ request: { method: 'GET', url: scope + 'app.js' }, respondWith: p => response = p });
  assert.equal((await response).cached, scope + 'app.js');
  let intercepted = false; handlers.fetch({ request: { method: 'GET', url: 'https://example.invalid/other/app.js' }, respondWith: () => intercepted = true }); assert.equal(intercepted, false);
});

for (const [name, rows, line] of [
  ['新形式から値の混在', ['e,2024/02/02,支出,食費,,1,', 'x,2024/02/03,支出,食費,,1,2'], 3],
  ['旧形式から空欄の混在', [startRow, 'e,2024/02/02,支出,食費,,1,'], 3],
  ['空残高の旧種類', ['o,2024/02/01,開始残高,,,1,'], 2],
  ['旧形式の支出0件', [startRow], 2],
  ['省く行の残高不一致', [startRow, 'e,2024/02/02,支出,食費,,1,9999', 'r,2024/02/03,補充,,,1,0'], 4],
  ['新形式の日付逆順', ['e,2024/02/03,支出,食費,,1,', 'x,2024/02/02,支出,食費,,1,'], 3]
]) test(name, () => assert.throws(() => C.importCSV(csv(rows)), new RegExp(line + '行目')));

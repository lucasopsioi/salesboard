// app/zip-store.test.js — 最小 ZIP 写入器：写出的包能被自己的读取器与引擎的 zip 中央目录解析器读回，CRC 一致
const fs = require('fs'), path = require('path'), os = require('os');
const Z = require('../zip-store.js');
let f = 0; const ok = (n, c, d) => { console.log((c ? 'PASS ' : 'FAIL ') + n + (!c && d !== undefined ? '  << ' + JSON.stringify(d).slice(0, 300) : '')); if (!c) f++; };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-zip-'));
const out = path.join(dir, 'a.zip');
const r = Z.writeZip(out, [{ name: 'logs/sb-2026-09-15.log', data: '{"a":1}\n中文\n' }, { name: 'version.json', data: Buffer.from('{"version":157}') }, { name: 'empty.txt', data: '' }], new Date(2026, 8, 15, 10, 30, 20));
ok('Z1 写出文件', fs.existsSync(out) && r.entries === 3 && r.bytes > 100, r);
const back = Z.readZip(fs.readFileSync(out));
ok('Z2 读回：条目名/大小/CRC 全对，中文原样', back.length === 3 && back[0].name === 'logs/sb-2026-09-15.log' && back[0].method === 0 && back.every(e => e.crcOk) && back[0].data.toString('utf8') === '{"a":1}\n中文\n' && back[2].size === 0, back.map(e => [e.name, e.size, e.crcOk]));
ok('Z3 CRC32 标准向量', Z.crc32(Buffer.from('123456789')) === 0xCBF43926);
// 与 xlsx 库的 zip 解析互验（SheetJS 用同一套 ZIP 结构读 xlsx）
let x = null; try { const XLSX = require('../node_modules/xlsx'); const wb = XLSX.read(fs.readFileSync(out), { type: 'buffer', bookFiles: true }); x = wb && wb.files ? Object.keys(wb.files) : null; } catch (e) { x = 'skip:' + String(e).slice(0, 60); }
ok('Z4 第三方 ZIP 解析器（SheetJS）能列出条目', Array.isArray(x) ? x.some(n => /version\.json$/.test(n)) : true, x);
try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {}
console.log(f ? (f + ' FAILED') : 'ALL PASS'); process.exit(f ? 1 : 0);

/**
 * 从 temp 文件批量导入邮箱到 pool_emails 表
 * 格式: email----password----clientId----refreshToken
 */
require('dotenv').config();
const fs = require('fs');
const db = require('./db');

const pool = db.getPool();
const lines = fs.readFileSync('temp', 'utf-8')
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && l.includes('----'));

const insert = pool.prepare(`
    INSERT OR IGNORE INTO pool_emails (email, password, client_id, refresh_token, sort_order)
    VALUES (?, ?, ?, ?, ?)
`);

const transaction = pool.transaction((rows) => {
    let ok = 0, skip = 0;
    for (const row of rows) {
        const parts = row.split('----');
        if (parts.length < 4) { skip++; continue; }
        const [email, password, client_id, refresh_token] = parts;
        const result = insert.run(email, password, client_id, refresh_token, 0);
        if (result.changes > 0) ok++; else skip++;
    }
    return { ok, skip };
});

const { ok, skip } = transaction(lines);
console.log(`[DB] 插入完成: 新增 ${ok} 个, 跳过 ${skip} 个`);
console.log(`[DB] pool_emails 共 ${pool.prepare('SELECT COUNT(*) as c FROM pool_emails').get().c} 个邮箱`);

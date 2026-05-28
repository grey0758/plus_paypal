const db = require('./src/core/db');

const email = 'dulcespica32153@outlook.com';

const tables = ['flow1_sessions', 'login_sessions', 'pool_emails', 'browser_persistence', 'access_tokens', 'checkout_sessions'];
for (const table of tables) {
    try {
        const rows = db.query(`SELECT * FROM ${table} WHERE email LIKE ? OR user_email LIKE ?`, [`%${email}%`, `%${email}%`]);
        if (rows.length > 0) {
            console.log(`\n=== ${table} (${rows.length} 条) ===`);
            rows.forEach((r, i) => console.log(JSON.stringify(r, null, 2)));
        } else {
            console.log(`\n${table}: 无数据`);
        }
    } catch (e) {
        console.log(`\n${table}: 表不存在或查询失败 - ${e.message}`);
    }
}

// 也查 login_sessions 表（按 email 字段名）
try {
    const ls = db.query('SELECT * FROM login_sessions WHERE email = ?', [email]);
    if (ls.length > 0) {
        console.log('\n=== login_sessions ===');
        ls.forEach(r => console.log(JSON.stringify(r, null, 2)));
    }
} catch (e) {}

// 查 flow1_sessions 表
try {
    const f1 = db.query('SELECT * FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 5', [email]);
    if (f1.length > 0) {
        console.log('\n=== flow1_sessions ===');
        f1.forEach(r => console.log(JSON.stringify(r, null, 2)));
    }
} catch (e) {}

db.close();

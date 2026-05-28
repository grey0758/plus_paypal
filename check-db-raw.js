const Database = require('better-sqlite3');
const path = require('path');
const dbPath = path.join(__dirname, 'data', 'plus_paypal.db');
const db = new Database(dbPath, { readonly: true });

console.log('=== 所有表 ===');
const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all();
tables.forEach(t => console.log(' -', t.name));

// 查 access_tokens
console.log('\n=== access_tokens ===');
try {
    const rows = db.prepare('SELECT email, chatgpt_plan_type, expires_at, length(access_token) as at_len, length(refresh_token) as rt_len, created_at FROM access_tokens ORDER BY created_at DESC').all();
    rows.forEach((r, i) => {
        console.log(`[${i + 1}] ${r.email} | plan=${r.chatgpt_plan_type} | at=${r.at_len} | rt=${r.rt_len} | expires=${r.expires_at}`);
    });
} catch (e) {
    console.log('失败:', e.message);
}

// 查 flow1_sessions 有 token 的
console.log('\n=== flow1_sessions (有 access_token) ===');
try {
    const rows = db.prepare('SELECT email, chatgpt_plan_type, expires_at, length(access_token) as at_len, status, step FROM flow1_sessions WHERE length(access_token) > 100 ORDER BY created_at DESC').all();
    rows.forEach((r, i) => {
        console.log(`[${i + 1}] ${r.email} | plan=${r.chatgpt_plan_type} | at=${r.at_len} | expires=${r.expires_at} | status=${r.status} | step=${r.step}`);
    });
} catch (e) {
    console.log('失败:', e.message);
}

db.close();

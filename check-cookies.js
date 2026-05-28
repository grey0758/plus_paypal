const Database = require('better-sqlite3');
const path = require('path');
const dbPath = path.join(__dirname, 'data', 'plus_paypal.db');
const db = new Database(dbPath, { readonly: true });

const rows = db.prepare('SELECT email, status, step, chatgpt_plan_type, length(access_token) as at_len, length(cookies) as ck_len, length(local_storage) as ls_len, expires_at FROM flow1_sessions WHERE length(cookies) > 100 ORDER BY created_at DESC').all();

console.log(`有 cookies 的账号 (${rows.length} 条):`);
rows.forEach((r, i) => {
    console.log(`[${i + 1}] ${r.email} | plan=${r.chatgpt_plan_type} | cookies=${r.ck_len} | localStorage=${r.ls_len} | at=${r.at_len} | status=${r.status} | step=${r.step}`);
});

db.close();

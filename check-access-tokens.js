const db = require('./src/core/db');

const rows = db.query(`
    SELECT email, chatgpt_account_id, chatgpt_plan_type, expires_at,
           length(access_token) as at_len,
           length(refresh_token) as rt_len,
           created_at
    FROM access_tokens
    ORDER BY created_at DESC
    LIMIT 20
`);

console.log(`=== access_tokens 表 (${rows.length} 条) ===`);
rows.forEach((r, i) => {
    console.log(`\n[${i + 1}] ${r.email}`);
    console.log(`    plan: ${r.chatgpt_plan_type}, account_id: ${r.chatgpt_account_id}`);
    console.log(`    access_token: ${r.at_len} chars, refresh_token: ${r.rt_len} chars`);
    console.log(`    expires: ${r.expires_at}`);
    console.log(`    created: ${r.created_at}`);
});

db.close();

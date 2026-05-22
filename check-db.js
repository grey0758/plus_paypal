const mysql = require('mysql2/promise');

async function check() {
    const conn = await mysql.createConnection({
        host: '103.73.161.157',
        user: 'plus_app',
        password: 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: 'plus_papay'
    });
    
    console.log('=== access_tokens 表 ===');
    const [rows] = await conn.execute('SELECT id, email, LEFT(access_token, 50) as token_preview, LENGTH(access_token) as token_len, chatgpt_plan_type, created_at FROM access_tokens ORDER BY created_at DESC LIMIT 5');
    console.table(rows);
    
    console.log('\n=== pool_emails 表 (uniquefarrell) ===');
    const [emails] = await conn.execute("SELECT id, email, registered, registered_at FROM pool_emails WHERE email LIKE '%uniquefarrell%'");
    console.table(emails);
    
    await conn.end();
}

check().catch(console.error);

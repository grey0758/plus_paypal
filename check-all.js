const mysql = require('mysql2/promise');

async function check() {
    const conn = await mysql.createConnection({
        host: '103.73.161.157',
        user: 'plus_app',
        password: 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: 'plus_papay'
    });
    
    console.log('=== checkout_sessions 表 ===');
    const [rows] = await conn.execute('SELECT id, email, LEFT(checkout_session_id, 50) as session_preview, ui_mode, processor_entity, status, created_at FROM checkout_sessions ORDER BY created_at DESC');
    console.table(rows);
    
    console.log('\n=== 关联查询 ===');
    const [full] = await conn.execute(`
        SELECT 
            e.email,
            t.chatgpt_plan_type,
            t.user_id,
            c.checkout_session_id,
            c.ui_mode,
            c.processor_entity,
            c.status
        FROM pool_emails e
        LEFT JOIN access_tokens t ON e.email = t.email
        LEFT JOIN checkout_sessions c ON e.email = c.email
        WHERE c.checkout_session_id IS NOT NULL
        ORDER BY c.created_at DESC
    `);
    console.table(full);
    
    await conn.end();
}

check().catch(console.error);

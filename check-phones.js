require('dotenv').config();
const mysql = require('mysql2/promise');

async function checkDB() {
    const config = {
        host: process.env.DB_HOST || '103.73.161.157',
        port: process.env.DB_PORT || 3306,
        user: process.env.DB_USER || 'plus_app',
        password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: process.env.DB_NAME || 'plus_papay'
    };
    
    let connection;
    try {
        connection = await mysql.createConnection(config);
        
        // 查看 paypal_phones 表
        console.log('--- paypal_phones 表 ---');
        const [phones] = await connection.query('SELECT * FROM paypal_phones LIMIT 5');
        console.log(JSON.stringify(phones, null, 2));
        
        // 查看 sms_verification_logs 表
        console.log('\n--- sms_verification_logs 表 ---');
        const [logs] = await connection.query('SELECT * FROM sms_verification_logs ORDER BY created_at DESC LIMIT 5');
        console.log(JSON.stringify(logs, null, 2));
        
    } catch (e) {
        console.error('❌ 错误:', e.message);
    } finally {
        if (connection) await connection.end();
        process.exit();
    }
}

checkDB();

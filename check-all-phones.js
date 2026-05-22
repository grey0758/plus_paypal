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
        
        // 搜索 +19437775861
        console.log('搜索手机号 +19437775861...');
        const [result1] = await connection.query("SELECT * FROM paypal_phones WHERE phone LIKE '%9437775861%'");
        console.log('paypal_phones:', result1);
        
        // 检查所有手机号
        console.log('\n所有 paypal_phones 手机号:');
        const [phones] = await connection.query('SELECT id, phone, api_url, status, in_use FROM paypal_phones ORDER BY id');
        phones.forEach(p => console.log(`  ${p.id}: ${p.phone} (in_use: ${p.in_use}, status: ${p.status})`));
        
    } catch (e) {
        console.error('❌ 错误:', e.message);
    } finally {
        if (connection) await connection.end();
        process.exit();
    }
}

checkDB();

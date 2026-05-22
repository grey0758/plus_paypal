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
        console.log('连接数据库:', config.host);
        connection = await mysql.createConnection(config);
        console.log('✅ 连接成功\n');
        
        // 查看所有表
        const [tables] = await connection.query('SHOW TABLES');
        console.log('📊 数据库表:');
        tables.forEach(t => console.log('  -', Object.values(t)[0]));
        
        console.log('\n--- checkout_sessions 表 ---');
        const [sessions] = await connection.query('SELECT id, email, paypal_url, status, created_at FROM checkout_sessions ORDER BY created_at DESC LIMIT 3');
        console.log(JSON.stringify(sessions, null, 2));
        
    } catch (e) {
        console.error('❌ 错误:', e.message);
    } finally {
        if (connection) await connection.end();
        process.exit();
    }
}

checkDB();

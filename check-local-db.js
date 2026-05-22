const mysql = require('mysql2/promise');

async function checkLocalDB() {
    console.log('检查本地数据库...');
    
    const localConfig = {
        host: 'localhost',
        port: 3306,
        user: 'root',
        password: '',
        database: 'plus_papay'
    };
    
    let connection;
    try {
        connection = await mysql.createConnection(localConfig);
        console.log('✅ 连接到本地数据库成功');
        
        // 检查 paypal_phones 表
        const [phones] = await connection.query('SELECT * FROM paypal_phones LIMIT 5');
        console.log(`\n📱 paypal_phones 表数据 (${phones.length} 条):`);
        if (phones.length > 0) {
            console.log(JSON.stringify(phones, null, 2));
        } else {
            console.log('暂无数据');
        }
        
        // 检查 sms_verification_logs 表
        const [logs] = await connection.query('SELECT * FROM sms_verification_logs ORDER BY created_at DESC LIMIT 5');
        console.log(`\n📝 sms_verification_logs 表数据 (${logs.length} 条):`);
        if (logs.length > 0) {
            console.log(JSON.stringify(logs, null, 2));
        } else {
            console.log('暂无数据');
        }
        
    } catch (e) {
        console.error('❌ 错误:', e.message);
    } finally {
        if (connection) await connection.end();
        process.exit();
    }
}

checkLocalDB();

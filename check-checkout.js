// 检查数据库中的长链接数据
require('dotenv').config();
const mysql = require('mysql2/promise');

async function checkCheckout() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || '103.73.161.157',
        port: Number(process.env.DB_PORT || 3306),
        user: process.env.DB_USER || 'plus_app',
        password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: process.env.DB_NAME || 'plus_papay'
    });
    
    console.log('========== 数据库检查 ==========');
    
    // 检查所有表
    try {
        const [tables] = await conn.query('SHOW TABLES');
        console.log('\n所有表:');
        tables.forEach(t => console.log('  - ' + Object.values(t)[0]));
    } catch (e) {
        console.log('获取表列表失败: ' + e.message);
    }
    
    // 检查 checkout_sessions 表
    try {
        const [rows] = await conn.query('SELECT * FROM checkout_sessions ORDER BY created_at DESC LIMIT 5');
        console.log('\n========== checkout_sessions 表数据 ==========');
        console.log('记录数: ' + rows.length);
        if (rows.length > 0) {
            rows.forEach((row, i) => {
                console.log(`\n--- 记录 ${i + 1} ---`);
                console.log('email: ' + row.email);
                console.log('paypal_url: ' + (row.paypal_url ? row.paypal_url.substring(0, 80) + '...' : 'null'));
                console.log('status: ' + row.status);
                console.log('created_at: ' + row.created_at);
            });
        }
    } catch (e) {
        console.log('checkout_sessions 表可能不存在: ' + e.message);
    }
    
    // 检查 product_assets 表（可能是主表）
    try {
        const [rows] = await conn.query('SELECT * FROM product_assets LIMIT 5');
        console.log('\n========== product_assets 表数据 ==========');
        console.log('记录数: ' + rows.length);
        if (rows.length > 0) {
            const cols = Object.keys(rows[0]);
            console.log('列: ' + cols.join(', '));
        }
    } catch (e) {
        console.log('product_assets 表查询失败: ' + e.message);
    }
    
    await conn.end();
    console.log('\n检查完成!');
}

checkCheckout().catch(console.error);

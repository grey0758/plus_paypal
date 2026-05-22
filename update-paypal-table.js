/**
 * 更新 paypal_phones 表结构
 */
require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_paypal',
    password: process.env.DB_PASSWORD || 'Z5aX4e@9',
    database: process.env.DB_NAME || 'plus_papay'
};

async function updateTable() {
    const connection = await mysql.createConnection(DB_CONFIG);
    
    try {
        console.log('更新 paypal_phones 表结构...\n');
        
        // 检查现有字段
        const [columns] = await connection.query('DESCRIBE paypal_phones');
        const existingFields = columns.map(c => c.Field);
        
        const alterStatements = [];
        
        // 添加缺失的字段
        if (!existingFields.includes('phone_prefix')) {
            alterStatements.push('ADD COLUMN phone_prefix VARCHAR(8) DEFAULT "+44" AFTER phone');
        }
        if (!existingFields.includes('country')) {
            alterStatements.push('ADD COLUMN country VARCHAR(8) DEFAULT "gb" AFTER api_url');
        }
        if (!existingFields.includes('success_count')) {
            alterStatements.push('ADD COLUMN success_count INT NOT NULL DEFAULT 0 AFTER fail_count');
        }
        if (!existingFields.includes('last_used_at')) {
            alterStatements.push('ADD COLUMN last_used_at TIMESTAMP NULL DEFAULT NULL AFTER fail_count');
        }
        if (!existingFields.includes('last_success_at')) {
            alterStatements.push('ADD COLUMN last_success_at TIMESTAMP NULL DEFAULT NULL AFTER last_used_at');
        }
        
        if (alterStatements.length > 0) {
            const sql = `ALTER TABLE paypal_phones ${alterStatements.join(', ')}`;
            console.log('执行 SQL:', sql);
            await connection.query(sql);
            console.log('✅ paypal_phones 表结构更新成功');
        } else {
            console.log('✅ paypal_phones 表结构已是最新');
        }
        
        // 验证更新后的结构
        console.log('\n更新后的表结构:');
        const [rows] = await connection.query('DESCRIBE paypal_phones');
        for (const row of rows) {
            console.log(`  ${row.Field.padEnd(20)} ${row.Type.padEnd(20)} ${row.Null}`);
        }
        
    } finally {
        await connection.end();
    }
}

updateTable()
    .then(() => {
        console.log('\n更新完成');
        process.exit(0);
    })
    .catch((error) => {
        console.error('\n❌ 更新失败:', error.message);
        process.exit(1);
    });

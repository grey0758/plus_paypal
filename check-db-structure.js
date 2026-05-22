/**
 * 检查数据库结构和表详情
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_app',
    password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: process.env.DB_NAME || 'plus_papay',
};

async function main() {
    console.log('='.repeat(70));
    console.log('数据库结构检查');
    console.log('='.repeat(70));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 获取所有表
        const [tables] = await connection.query(`
            SELECT TABLE_NAME, TABLE_ROWS
            FROM information_schema.TABLES 
            WHERE TABLE_SCHEMA = ? 
            ORDER BY TABLE_NAME
        `, [DB_CONFIG.database]);

        console.log('【1. 数据库表列表】');
        console.log('-'.repeat(50));
        for (const t of tables) {
            console.log(`  ${t.TABLE_NAME} (${t.TABLE_ROWS || 0} 行)`);
        }
        console.log();

        // 2. 检查与手机相关的表结构
        const phoneTables = ['paypal_phones', 'oauth_phones', 'auth_phone_assets', 'pool_phones'];
        
        console.log('【2. 手机号相关表结构】');
        console.log('-'.repeat(70));
        
        for (const tableName of phoneTables) {
            try {
                const [columns] = await connection.query(`DESCRIBE ${tableName}`);
                console.log(`\n📋 ${tableName}:`);
                for (const col of columns) {
                    const nullable = col.Null === 'YES' ? '(可空)' : '(非空)';
                    const key = col.Key === 'PRI' ? '🔑 主键' : col.Key === 'UNI' ? '🔐 唯一' : '';
                    console.log(`   ${col.Field.padEnd(25)} ${col.Type.padEnd(25)} ${nullable} ${key}`);
                }
            } catch (e) {
                console.log(`\n  ⚠️ 表 ${tableName} 不存在`);
            }
        }
        console.log();

        // 3. 检查验证码相关表
        console.log('【3. 验证码相关表结构】');
        console.log('-'.repeat(70));
        
        const smsTables = ['sms_verification_logs'];
        for (const tableName of smsTables) {
            try {
                const [columns] = await connection.query(`DESCRIBE ${tableName}`);
                console.log(`\n📋 ${tableName}:`);
                for (const col of columns) {
                    console.log(`   ${col.Field.padEnd(25)} ${col.Type}`);
                }
            } catch (e) {
                console.log(`  ⚠️ 表 ${tableName} 不存在`);
            }
        }
        console.log();

        // 4. 数据统计
        console.log('【4. 数据统计】');
        console.log('-'.repeat(50));
        
        const countQueries = [
            'SELECT COUNT(*) as count FROM paypal_phones',
            'SELECT COUNT(*) as count FROM oauth_phones',
            'SELECT COUNT(*) as count FROM auth_phone_assets',
            'SELECT COUNT(*) as count FROM pool_phones',
            'SELECT COUNT(*) as count FROM pool_emails',
            'SELECT COUNT(*) as count FROM sms_verification_logs',
        ];
        
        for (const sql of countQueries) {
            const tableName = sql.match(/FROM (\w+)/)[1];
            try {
                const [[row]] = await connection.query(sql);
                console.log(`  ${tableName}: ${row.count} 条`);
            } catch (e) {
                console.log(`  ${tableName}: 不存在`);
            }
        }
        console.log();

        // 5. 样本数据
        console.log('【5. paypal_phones 样本数据】');
        console.log('-'.repeat(70));
        const [samples] = await connection.query('SELECT * FROM paypal_phones LIMIT 2');
        for (const s of samples) {
            console.log(JSON.stringify(s, null, 2));
        }
        console.log();

        console.log('【6. auth_phone_assets 样本数据】');
        console.log('-'.repeat(70));
        const [authSamples] = await connection.query('SELECT * FROM auth_phone_assets LIMIT 2');
        for (const s of authSamples) {
            console.log(JSON.stringify(s, null, 2));
        }
        console.log();

        console.log('='.repeat(70));

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

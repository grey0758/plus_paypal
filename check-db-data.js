/**
 * 数据库数据检查脚本
 * 检查手机号和邮箱数据是否已录入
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
    console.log('='.repeat(60));
    console.log('数据库数据检查');
    console.log('='.repeat(60));
    console.log(`数据库: ${DB_CONFIG.host}:${DB_CONFIG.port}/${DB_CONFIG.database}`);
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 检查数据库中所有相关表
        const [tables] = await connection.query(`
            SELECT TABLE_NAME 
            FROM information_schema.TABLES 
            WHERE TABLE_SCHEMA = ? 
            AND TABLE_NAME IN (
                'pool_phones', 'paypal_phones', 'oauth_phones', 'auth_phone_assets',
                'pool_emails', 'phone_assets', 'product_assets'
            )
        `, [DB_CONFIG.database]);

        console.log('【1. 相关表检查】');
        console.log('-'.repeat(40));
        if (tables.length === 0) {
            console.log('未找到任何相关表！');
        } else {
            for (const t of tables) {
                console.log(`  ✅ ${t.TABLE_NAME}`);
            }
        }
        console.log();

        // 2. 检查 pool_phones 表 (plus_gopay 使用的)
        console.log('【2. pool_phones 表 (OpenAI Auth 手机验证池)】');
        console.log('-'.repeat(40));
        try {
            const [rows] = await connection.query('SELECT COUNT(*) as count FROM pool_phones');
            console.log(`  总记录数: ${rows[0].count}`);
            
            if (rows[0].count > 0) {
                const [samples] = await connection.query(
                    'SELECT id, phone, api_key, api_url, is_active, used_email FROM pool_phones LIMIT 3'
                );
                console.log('  示例数据:');
                for (const s of samples) {
                    console.log(`    - ${s.phone} | API: ${s.api_key ? '有' : '无'} | URL: ${s.api_url ? '有' : '无'} | 活跃: ${s.is_active}`);
                }
            }
        } catch (e) {
            console.log(`  表不存在或查询失败: ${e.message}`);
        }
        console.log();

        // 3. 检查 paypal_phones 表 (plus_gopay 使用的)
        console.log('【3. paypal_phones 表 (PayPal 手机号池)】');
        console.log('-'.repeat(40));
        try {
            const [rows] = await connection.query('SELECT COUNT(*) as count FROM paypal_phones');
            console.log(`  总记录数: ${rows[0].count}`);
            
            if (rows[0].count > 0) {
                const [samples] = await connection.query(
                    'SELECT id, phone, sms_api_key, api_url, status FROM paypal_phones LIMIT 3'
                );
                console.log('  示例数据:');
                for (const s of samples) {
                    console.log(`    - ${s.phone} | SMS API: ${s.sms_api_key ? '有' : '无'} | URL: ${s.api_url} | 状态: ${s.status}`);
                }
            }
        } catch (e) {
            console.log(`  表不存在或查询失败: ${e.message}`);
        }
        console.log();

        // 4. 检查 pool_emails 表 (邮箱池)
        console.log('【4. pool_emails 表 (邮箱池)】');
        console.log('-'.repeat(40));
        try {
            const [rows] = await connection.query('SELECT COUNT(*) as count FROM pool_emails');
            console.log(`  总记录数: ${rows[0].count}`);
            
            if (rows[0].count > 0) {
                const [samples] = await connection.query(
                    'SELECT id, email, password, client_id, refresh_token, registered, is_active FROM pool_emails LIMIT 3'
                );
                console.log('  示例数据:');
                for (const s of samples) {
                    console.log(`    - ${s.email} | 密码: ${s.password ? '有' : '无'} | ClientID: ${s.client_id ? '有' : '无'} | RefreshToken: ${s.refresh_token ? '有' : '无'} | 已注册: ${s.registered} | 活跃: ${s.is_active}`);
                }
            }
        } catch (e) {
            console.log(`  表不存在或查询失败: ${e.message}`);
        }
        console.log();

        // 5. 检查 phone_assets 表
        console.log('【5. phone_assets 表 (手机资产)】');
        console.log('-'.repeat(40));
        try {
            const [rows] = await connection.query('SELECT COUNT(*) as count FROM phone_assets');
            console.log(`  总记录数: ${rows[0].count}`);
            
            if (rows[0].count > 0) {
                const [samples] = await connection.query(
                    'SELECT id, phone, sms_api_key, status, is_active FROM phone_assets LIMIT 3'
                );
                console.log('  示例数据:');
                for (const s of samples) {
                    console.log(`    - ${s.phone} | SMS API: ${s.sms_api_key ? '有' : '无'} | 状态: ${s.status}`);
                }
            }
        } catch (e) {
            console.log(`  表不存在或查询失败: ${e.message}`);
        }
        console.log();

        // 6. 测试获取可用数据
        console.log('【6. 测试获取可用数据】');
        console.log('-'.repeat(40));
        
        // 测试获取可用邮箱
        try {
            const [email] = await connection.query(`
                SELECT id, email, password, client_id, refresh_token
                FROM pool_emails
                WHERE is_active = 1 AND registered = 0
                LIMIT 1
            `);
            if (email.length > 0) {
                console.log(`  ✅ 可用邮箱: ${email[0].email}`);
            } else {
                console.log(`  ❌ 没有可用的邮箱`);
            }
        } catch (e) {
            console.log(`  ❌ 获取邮箱失败: ${e.message}`);
        }

        // 测试获取可用手机号 (pool_phones)
        try {
            const [phone] = await connection.query(`
                SELECT id, phone, api_key, api_url
                FROM pool_phones
                WHERE is_active = 1 AND used_email IS NULL
                LIMIT 1
            `);
            if (phone.length > 0) {
                console.log(`  ✅ 可用手机号 (pool_phones): ${phone[0].phone}`);
            } else {
                console.log(`  ⚠️ 没有可用的手机号 (pool_phones)`);
            }
        } catch (e) {
            console.log(`  ⚠️ pool_phones 查询失败: ${e.message}`);
        }

        // 测试获取可用手机号 (paypal_phones)
        try {
            const [phone] = await connection.query(`
                SELECT id, phone, sms_api_key, api_url
                FROM paypal_phones
                WHERE is_active = 1 AND (status = '正常' OR status = '可用')
                LIMIT 1
            `);
            if (phone.length > 0) {
                console.log(`  ✅ 可用手机号 (paypal_phones): ${phone[0].phone}`);
            } else {
                console.log(`  ⚠️ 没有可用的手机号 (paypal_phones)`);
            }
        } catch (e) {
            console.log(`  ⚠️ paypal_phones 查询失败: ${e.message}`);
        }

        console.log();
        console.log('='.repeat(60));
        console.log('检查完成');
        console.log('='.repeat(60));

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

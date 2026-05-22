/**
 * 检查导入后的数据和代码兼容性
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
    console.log('检查数据格式和代码兼容性');
    console.log('='.repeat(60));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 检查 paypal_phones 数据
        console.log('【paypal_phones 数据】');
        console.log('-'.repeat(50));
        const [paypal] = await connection.query('SELECT * FROM paypal_phones LIMIT 3');
        for (const p of paypal) {
            console.log(`  手机号: ${p.phone}`);
            console.log(`  sms_api_key: "${p.sms_api_key}"`);
            console.log(`  api_url: ${p.api_url}`);
            console.log();
        }

        // 2. 检查 auth_phone_assets 数据
        console.log('【auth_phone_assets 数据】');
        console.log('-'.repeat(50));
        const [auth] = await connection.query('SELECT * FROM auth_phone_assets LIMIT 3');
        for (const p of auth) {
            console.log(`  手机号: ${p.phone}`);
            console.log(`  api_url: ${p.api_url}`);
            console.log();
        }

        // 3. 分析问题
        console.log('【问题分析】');
        console.log('-'.repeat(50));
        console.log(`  当前 api_url 不包含 key`);
        console.log(`  当前 sms_api_key 为空`);
        console.log(`  需要决定如何处理 key 的存储和使用`);
        console.log();

        console.log('【建议方案】');
        console.log('-'.repeat(50));
        console.log(`  方案 A: 在 sms_api_key 中单独存储 key`);
        console.log(`  方案 B: 将 key 保留在 api_url 中（不变）`);
        console.log(`  方案 C: 将 key 存入 .env 环境变量，api_url 只存基础地址`);
        console.log();

        console.log('='.repeat(60));

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

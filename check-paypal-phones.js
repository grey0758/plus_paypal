/**
 * 检查 paypal_phones 表的详细数据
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
    console.log('paypal_phones 表详细数据检查');
    console.log('='.repeat(70));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 获取所有 paypal_phones 数据
        const [rows] = await connection.query(`
            SELECT 
                id, phone, sms_api_key, api_url, 
                country, status, is_active,
                usage_count, success_count, fail_count,
                locked_at, locked_by, created_at
            FROM paypal_phones
            ORDER BY id ASC
        `);

        console.log(`总记录数: ${rows.length}`);
        console.log();

        // 2. 统计有/无 API Key 的数量
        let hasApiKey = 0;
        let noApiKey = 0;
        let hasApiUrl = 0;
        let noApiUrl = 0;

        for (const r of rows) {
            if (r.sms_api_key && r.sms_api_key.trim()) hasApiKey++;
            else noApiKey++;
            
            if (r.api_url && r.api_url.trim()) hasApiUrl++;
            else noApiUrl++;
        }

        console.log('【API Key 统计】');
        console.log('-'.repeat(40));
        console.log(`  有 API Key: ${hasApiKey}`);
        console.log(`  无 API Key: ${noApiKey}`);
        console.log();

        console.log('【API URL 统计】');
        console.log('-'.repeat(40));
        console.log(`  有 API URL: ${hasApiUrl}`);
        console.log(`  无 API URL: ${noApiUrl}`);
        console.log();

        // 3. 按状态分组统计
        const statusMap = {};
        for (const r of rows) {
            const status = r.status || '未知';
            if (!statusMap[status]) statusMap[status] = 0;
            statusMap[status]++;
        }

        console.log('【状态统计】');
        console.log('-'.repeat(40));
        for (const [status, count] of Object.entries(statusMap)) {
            console.log(`  ${status}: ${count}`);
        }
        console.log();

        // 4. 详细列出所有数据
        console.log('【详细数据】');
        console.log('-'.repeat(70));
        console.log('ID | 手机号 | API Key | API URL | 状态 | 使用次数');
        console.log('-'.repeat(70));
        
        for (const r of rows) {
            const keyDisplay = r.sms_api_key 
                ? (r.sms_api_key.length > 8 ? r.sms_api_key.substring(0, 8) + '...' : r.sms_api_key)
                : '(无)';
            const urlDisplay = r.api_url 
                ? (r.api_url.length > 30 ? r.api_url.substring(0, 30) + '...' : r.api_url)
                : '(无)';
            console.log(
                `${String(r.id).padStart(2)} | ${r.phone.padEnd(15)} | ${keyDisplay.padEnd(12)} | ${urlDisplay.padEnd(35)} | ${r.status.padEnd(8)} | ${r.usage_count}`
            );
        }
        console.log();

        // 5. 分析哪些 API URL 包含 key
        console.log('【API URL 分析（可能包含嵌入的 key）】');
        console.log('-'.repeat(70));
        
        const urlPatterns = {};
        for (const r of rows) {
            if (r.api_url) {
                // 提取 URL 模式（去掉 key 参数）
                let pattern = r.api_url.replace(/key=[^&]+/g, 'key=***');
                pattern = pattern.replace(/\?.*$/, ''); // 只保留域名部分
                if (!urlPatterns[pattern]) urlPatterns[pattern] = [];
                urlPatterns[pattern].push({
                    phone: r.phone,
                    fullUrl: r.api_url,
                    hasKey: r.api_url.includes('key='),
                    smsApiKey: r.sms_api_key
                });
            }
        }

        for (const [pattern, items] of Object.entries(urlPatterns)) {
            console.log(`\n模式: ${pattern}`);
            console.log(`  数量: ${items.length}`);
            console.log(`  URL 中含 key: ${items.filter(i => i.hasKey).length}`);
            console.log(`  SMS API Key 字段有值: ${items.filter(i => i.smsApiKey).length}`);
        }

        console.log();
        console.log('='.repeat(70));

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

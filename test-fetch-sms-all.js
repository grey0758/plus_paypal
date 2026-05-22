/**
 * 测试获取验证码 - 切换手机号测试
 */

require('dotenv').config();
const axios = require('axios');
const mysql = require('mysql2/promise');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_app',
    password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: process.env.DB_NAME || 'plus_papay',
};

// 验证码正则表达式 - 更精确的匹配
const CODE_REGEX_4 = /\b(\d{4})\b/g;
const CODE_REGEX_5 = /\b(\d{5})\b/g;
const CODE_REGEX_6 = /\b(\d{6})\b/g;

/**
 * 从响应中提取验证码（排除日期和其他干扰）
 */
function extractCode(responseData) {
    const text = typeof responseData === 'string' ? responseData : JSON.stringify(responseData);
    
    // 先检查是否有 STATUS_OK:xxxxx 格式
    const statusOkMatch = text.match(/STATUS_OK[:：](\d{4,6})/);
    if (statusOkMatch) {
        return statusOkMatch[1];
    }
    
    // 检查 JSON 格式中的验证码字段
    try {
        const json = typeof responseData === 'string' ? JSON.parse(responseData) : responseData;
        if (json.code && typeof json.code === 'string') return json.code;
        if (json.verificationCode) return json.verificationCode;
        if (json.sms) return String(json.sms).match(/\d+/)?.[0] || json.sms;
    } catch {}
    
    // 排除日期格式
    const patterns = [
        /(?<![0-9])(\d{6})(?![0-9])/,
        /(?<![0-9])(\d{5})(?![0-9])/,
        /(?<![0-9])(\d{4})(?![0-9])/,
    ];
    
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match) {
            const num = match[1];
            if (!/^20\d{2}$/.test(num) && !/^[0-3]\d{3}$/.test(num)) {
                return num;
            }
        }
    }
    
    return null;
}

async function fetchCode(apiUrl, phone, provider) {
    console.log(`[${provider}] 正在获取验证码...`);
    console.log(`[${provider}] 手机号: ${phone}`);
    console.log(`[${provider}] URL: ${apiUrl}`);
    
    try {
        const response = await axios.get(apiUrl, {
            timeout: 15000
        });
        
        const data = response.data;
        const responseText = typeof data === 'string' ? data : JSON.stringify(data);
        console.log(`[${provider}] 响应: ${responseText.substring(0, 300)}`);
        
        // 检查是否有验证码
        const code = extractCode(data);
        if (code) {
            console.log(`[${provider}] ✅ 获取到验证码: ${code}`);
            return code;
        }
        
        // 判断状态
        if (responseText.includes('no') || responseText.includes('暂无') || responseText.includes('没有收到')) {
            console.log(`[${provider}] 暂无验证码`);
            return null;
        }
        
        if (responseText.includes('STATUS_OK') || responseText.includes('成功')) {
            console.log(`[${provider}] ✅ 成功`);
            return code;
        }
        
        return null;
        
    } catch (error) {
        console.error(`[${provider}] ❌ 请求失败: ${error.message}`);
        return null;
    }
}

async function main() {
    console.log('='.repeat(70));
    console.log('测试获取验证码 - 多手机号测试');
    console.log('='.repeat(70));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 获取所有 paypal_phones 并逐个测试
        console.log('【测试 paypal_phones】');
        console.log('-'.repeat(50));
        
        const [paypalPhones] = await connection.query(`
            SELECT phone, api_url FROM paypal_phones 
            WHERE status = '正常' AND is_active = 1
            ORDER BY id
        `);
        
        console.log(`共 ${paypalPhones.length} 个手机号，开始测试...\n`);
        
        for (let i = 0; i < paypalPhones.length; i++) {
            const { phone, api_url } = paypalPhones[i];
            console.log(`\n>>> 测试 ${i + 1}/${paypalPhones.length}: ${phone}`);
            console.log('-'.repeat(40));
            
            const code = await fetchCode(api_url, phone, '62-US');
            
            if (code) {
                console.log(`\n🎉 成功获取验证码: ${code}`);
                console.log(`手机号: ${phone}`);
                break;
            }
            
            // 如果是 no（没有发送过短信），继续测试下一个
            if (i < paypalPhones.length - 1) {
                console.log('继续测试下一个手机号...\n');
                await new Promise(r => setTimeout(r, 1000));
            }
        }
        
        console.log('\n' + '='.repeat(70));
        console.log('paypal_phones 测试完成');
        console.log('='.repeat(70));

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

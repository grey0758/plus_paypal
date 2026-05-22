/**
 * 测试获取验证码
 * 测试两个模块：
 * 1. paypal_phones - 通过 a.62-us.com 或 sms.699.chat 获取
 * 2. auth_phone_assets - 通过 mail-api.yuecheng.shop 获取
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
// 验证码通常是 4-6 位纯数字，但不是日期格式
const CODE_REGEX_4 = /\b(\d{4})\b/g;  // 4位数字
const CODE_REGEX_5 = /\b(\d{5})\b/g;  // 5位数字
const CODE_REGEX_6 = /\b(\d{6})\b/g;  // 6位数字

/**
 * 从响应中提取验证码（排除日期和其他干扰）
 */
function extractCode(responseData) {
    const text = typeof responseData === 'string' ? responseData : JSON.stringify(responseData);
    
    // 先检查是否有 STATUS_OK:xxxxx 格式（62-us 常用）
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
    
    // 排除日期格式的 4 位数字（2026, 2025 等）
    // 验证码通常是 4-6 位，但有特定模式
    const patterns = [
        /(?<![0-9])(\d{6})(?![0-9])/,  // 6位数字
        /(?<![0-9])(\d{5})(?![0-9])/,  // 5位数字
        /(?<![0-9])(\d{4})(?![0-9])/,    // 4位数字
    ];
    
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match) {
            const num = match[1];
            // 排除年份和明显的日期
            if (!/^20\d{2}$/.test(num) && !/^[0-3]\d{3}$/.test(num)) {
                return num;
            }
        }
    }
    
    return null;
}

/**
 * 调用 62-us.com 或 699.chat API 获取验证码
 */
async function fetchCode62US(apiUrl, phone) {
    console.log(`[62-US] 正在获取验证码...`);
    console.log(`[62-US] URL: ${apiUrl}`);
    
    try {
        const response = await axios.get(apiUrl, {
            timeout: 10000
        });
        
        const data = response.data;
        console.log(`[62-US] 响应类型: ${typeof data}`);
        console.log(`[62-US] 响应内容: ${typeof data === 'string' ? data.substring(0, 200) : JSON.stringify(data).substring(0, 200)}`);
        
        // 62-us.com 返回格式可能是:
        // "STATUS_WAIT_CODE" - 等待
        // "STATUS_OK:123456" - 收到验证码
        // "NO_ACTIVATION" - 没有激活
        // "ERROR_NO_BALANCE" - 余额不足
        
        if (typeof data === 'string') {
            if (data.startsWith('STATUS_OK:')) {
                const code = data.split(':')[1];
                console.log(`[62-US] ✅ 获取到验证码: ${code}`);
                return code;
            }
            
            // 检查是否包含验证码
            const code = extractCode(data);
            if (code) {
                console.log(`[62-US] ✅ 从文本中提取验证码: ${code}`);
                return code;
            }
            
            console.log(`[62-US] 响应: ${data}`);
            return null;
        }
        
        // JSON 格式
        if (data.code || data.verificationCode || data.sms) {
            const code = data.code || data.verificationCode || data.sms;
            console.log(`[62-US] ✅ 从JSON获取验证码: ${code}`);
            return code;
        }
        
        return null;
        
    } catch (error) {
        console.error(`[62-US] ❌ 请求失败: ${error.message}`);
        return null;
    }
}

/**
 * 调用 mail-api.yuecheng.shop API 获取验证码
 */
async function fetchCodeYueCheng(apiUrl, phone) {
    console.log(`[YueCheng] 正在获取验证码...`);
    console.log(`[YueCheng] URL: ${apiUrl}`);
    
    try {
        const response = await axios.get(apiUrl, {
            timeout: 10000
        });
        
        const data = response.data;
        console.log(`[YueCheng] 响应类型: ${typeof data}`);
        console.log(`[YueCheng] 响应内容: ${typeof data === 'string' ? data.substring(0, 200) : JSON.stringify(data).substring(0, 200)}`);
        
        // YueCheng API 可能返回的格式:
        // {"code": 200, "msg": "ok", "data": {"sms": "123456"}}
        // {"code": 0, "msg": "暂无短信"}
        
        if (typeof data === 'string') {
            const code = extractCode(data);
            if (code) {
                console.log(`[YueCheng] ✅ 从文本中提取验证码: ${code}`);
                return code;
            }
            console.log(`[YueCheng] 响应: ${data}`);
            return null;
        }
        
        // JSON 格式
        if (data.code === 200 && data.data) {
            if (data.data.sms || data.data.code || data.data.verificationCode) {
                const code = data.data.sms || data.data.code || data.data.verificationCode;
                console.log(`[YueCheng] ✅ 获取验证码: ${code}`);
                return code;
            }
        }
        
        if (data.code === 0 || data.code === 400) {
            console.log(`[YueCheng] 暂无短信或请求失败: ${data.msg}`);
            return null;
        }
        
        return null;
        
    } catch (error) {
        console.error(`[YueCheng] ❌ 请求失败: ${error.message}`);
        return null;
    }
}

/**
 * 轮询获取验证码
 */
async function pollForCode(fetchFunc, phone, maxRetries = 5, interval = 5000) {
    for (let i = 0; i < maxRetries; i++) {
        console.log(`\n--- 尝试 ${i + 1}/${maxRetries} ---`);
        
        const code = await fetchFunc();
        
        if (code) {
            return code;
        }
        
        if (i < maxRetries - 1) {
            console.log(`等待 ${interval / 1000} 秒后重试...`);
            await new Promise(r => setTimeout(r, interval));
        }
    }
    
    return null;
}

async function main() {
    console.log('='.repeat(70));
    console.log('测试获取验证码功能');
    console.log('='.repeat(70));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 1. 测试 paypal_phones
        console.log('【测试 1: paypal_phones (62-US / 699.Chat)】');
        console.log('-'.repeat(50));
        
        const [paypalPhones] = await connection.query(`
            SELECT phone, api_url FROM paypal_phones 
            WHERE status = '正常' AND in_use = 0 
            LIMIT 1
        `);
        
        if (paypalPhones.length > 0) {
            const { phone, api_url } = paypalPhones[0];
            console.log(`手机号: ${phone}`);
            
            const code = await pollForCode(
                () => fetchCode62US(api_url, phone),
                phone,
                3,
                3000
            );
            
            if (code) {
                console.log(`\n✅ paypal_phones 测试成功! 验证码: ${code}`);
            } else {
                console.log(`\n⚠️ paypal_phones: 未能获取验证码（可能当前没有短信或手机未激活）`);
            }
        } else {
            console.log('没有可用的 paypal_phones');
        }
        console.log();

        // 2. 测试 auth_phone_assets
        console.log('【测试 2: auth_phone_assets (YueCheng)】');
        console.log('-'.repeat(50));
        
        const [authPhones] = await connection.query(`
            SELECT phone, api_url FROM auth_phone_assets 
            WHERE status = '可用' AND in_use = 0 
            LIMIT 1
        `);
        
        if (authPhones.length > 0) {
            const { phone, api_url } = authPhones[0];
            console.log(`手机号: ${phone}`);
            
            const code = await pollForCode(
                () => fetchCodeYueCheng(api_url, phone),
                phone,
                3,
                3000
            );
            
            if (code) {
                console.log(`\n✅ auth_phone_assets 测试成功! 验证码: ${code}`);
            } else {
                console.log(`\n⚠️ auth_phone_assets: 未能获取验证码（可能当前没有短信或手机未激活）`);
            }
        } else {
            console.log('没有可用的 auth_phone_assets');
        }
        console.log();

        console.log('='.repeat(70));
        console.log('测试完成');
        console.log('='.repeat(70));
        console.log();
        console.log('注意: 如果显示"暂无短信"，说明 API 正常工作但当前没有收到验证码。');
        console.log('需要先在目标网站使用这个手机号发送验证码请求，然后再来获取。');

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

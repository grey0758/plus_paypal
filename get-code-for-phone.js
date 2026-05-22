/**
 * 查找特定手机号并获取验证码
 */

require('dotenv').config();
const mysql = require('mysql2/promise');
const axios = require('axios');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_app',
    password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: process.env.DB_NAME || 'plus_papay',
};

async function main() {
    console.log('='.repeat(60));
    console.log('查找手机号并获取验证码');
    console.log('='.repeat(60));
    console.log();

    const connection = await mysql.createConnection(DB_CONFIG);

    try {
        // 查找手机号
        const [phones] = await connection.query(`
            SELECT * FROM paypal_phones WHERE phone LIKE '%7775861%'
        `);

        if (phones.length === 0) {
            console.log('未找到手机号 7775861');
            return;
        }

        const phone = phones[0];
        console.log('找到手机号:');
        console.log(JSON.stringify(phone, null, 2));
        console.log();

        // 获取验证码
        const apiUrl = phone.api_url;
        console.log('正在获取验证码...');
        console.log(`URL: ${apiUrl}`);
        console.log();

        // 轮询 5 次
        for (let i = 0; i < 5; i++) {
            console.log(`--- 尝试 ${i + 1}/5 ---`);
            
            try {
                const response = await axios.get(apiUrl, {
                    timeout: 15000
                });
                
                const data = response.data;
                const text = typeof data === 'string' ? data : JSON.stringify(data);
                
                console.log(`响应: ${text}`);
                
                // 检查是否有验证码
                // 格式: yes|PayPal: 852242 is your security code...
                // 或: STATUS_OK:852242
                if (text.includes('STATUS_OK:')) {
                    const match = text.match(/STATUS_OK[:：](\d+)/);
                    if (match) {
                        console.log();
                        console.log('🎉 获取到验证码:', match[1]);
                        return;
                    }
                }
                
                // yes|PayPal: 852242... 格式
                const yesMatch = text.match(/yes\|[^:：]*[:：]\s*(\d{4,8})/);
                if (yesMatch) {
                    console.log();
                    console.log('🎉 获取到验证码:', yesMatch[1]);
                    return;
                }
                
                // 检查 JSON 格式
                try {
                    const json = typeof data === 'string' ? JSON.parse(data) : data;
                    if (json.code && json.data?.sms) {
                        console.log();
                        console.log('🎉 获取到验证码:', json.data.sms);
                        return;
                    }
                } catch {}
                
                if (i < 4) {
                    console.log('暂无验证码，等待 5 秒...');
                    await new Promise(r => setTimeout(r, 5000));
                }
                
            } catch (error) {
                console.error(`请求失败: ${error.message}`);
            }
        }

        console.log();
        console.log('未能获取到验证码（可能还没收到短信）');

    } finally {
        await connection.end();
    }
}

main().catch(console.error);

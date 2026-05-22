/**
 * 更新测试数据
 */
require('dotenv').config();
const db = require('./database-module');

async function updateTestData() {
    console.log('更新测试数据...\n');
    
    // 检查现有数据
    const [existing] = await db.query('SELECT * FROM paypal_phones');
    console.log('当前 PayPal 手机号:');
    console.log(JSON.stringify(existing, null, 2));
    
    // 插入测试数据
    const testPhones = [
        {
            phone: '+447911123456',
            phone_prefix: '+44',
            api_key: process.env.SMS_API_KEY || 'test_api_key_12345',
            api_url: process.env.SMS_API_URL || 'https://api.sms-activate.org/stubs/handler_api.php',
            country: 'gb',
            status: '正常'
        },
        {
            phone: '+447911123457',
            phone_prefix: '+44',
            api_key: process.env.SMS_API_KEY || 'test_api_key_12345',
            api_url: process.env.SMS_API_URL || 'https://api.sms-activate.org/stubs/handler_api.php',
            country: 'gb',
            status: '正常'
        }
    ];
    
    for (const phone of testPhones) {
        await db.savePayPalPhone(phone);
        console.log(`✅ 已添加/更新: ${phone.phone}`);
    }
    
    // 验证
    const [updated] = await db.query('SELECT * FROM paypal_phones');
    console.log('\n更新后的 PayPal 手机号:');
    console.log(JSON.stringify(updated, null, 2));
    
    // 添加 OAuth 测试数据
    const testOAuthPhones = [
        {
            phone: '+12025551234',
            phone_prefix: '+1',
            api_key: process.env.SMS_API_KEY || 'test_api_key_12345',
            api_url: process.env.SMS_API_URL || 'https://api.sms-activate.org/stubs/handler_api.php',
            country: 'us',
            status: '正常'
        }
    ];
    
    for (const phone of testOAuthPhones) {
        await db.saveOAuthPhone(phone);
        console.log(`✅ 已添加/更新 OAuth: ${phone.phone}`);
    }
    
    await db.close();
    console.log('\n测试数据已添加');
}

updateTestData().catch(console.error);

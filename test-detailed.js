/**
 * 详细测试脚本
 */
require('dotenv').config();
const db = require('./database-module');
const emailCode = require('./email-code');
const smsCode = require('./sms-code');

async function testAll() {
    console.log('='.repeat(60));
    console.log('验证码模块详细测试');
    console.log('='.repeat(60));
    
    // 1. 测试邮箱
    console.log('\n【1. 邮箱验证码模块】\n');
    
    const emailRecord = await db.getAvailableEmail();
    if (emailRecord) {
        console.log(`邮箱: ${emailRecord.email}`);
        console.log(`Client ID: ${emailRecord.client_id?.substring(0, 20)}...`);
        
        const verifyResult = await emailCode.verifyApi(
            emailRecord.client_id,
            emailRecord.refresh_token
        );
        
        if (verifyResult.success) {
            console.log('状态: ✅ API 连接正常');
        } else {
            console.log(`状态: ❌ API 连接失败 - ${verifyResult.message}`);
        }
    } else {
        console.log('状态: ❌ 没有可用邮箱');
    }
    
    // 2. 测试 PayPal 手机
    console.log('\n【2. PayPal 手机验证码模块】\n');
    
    const paypalRecord = await db.getAvailablePayPalPhone();
    if (paypalRecord) {
        console.log(`手机号: ${paypalRecord.phone}`);
        console.log(`API URL: ${paypalRecord.api_url}`);
        console.log(`API Key: ${paypalRecord.api_key?.substring(0, 20)}...`);
        
        const verifyResult = await smsCode.verifyApi(paypalRecord.api_url, paypalRecord.api_key);
        
        if (verifyResult.success) {
            console.log(`状态: ✅ API 连接正常，余额: ${verifyResult.balance}`);
            console.log('\n可以尝试获取验证码:');
            console.log(`  await smsCode.fetchPayPalCode()`);
        } else {
            console.log(`状态: ❌ API 连接失败 - ${verifyResult.error}`);
            console.log('\n可能原因:');
            console.log('  1. API Key 已过期');
            console.log('  2. API URL 已变更');
            console.log('  3. 余额不足');
        }
    } else {
        console.log('状态: ❌ 没有可用 PayPal 手机号');
        console.log('\n提示: 使用 import-phones.js 导入手机号');
    }
    
    // 3. 测试 OAuth 手机
    console.log('\n【3. OAuth 手机验证码模块】\n');
    
    const oauthRecord = await db.getAvailableOAuthPhone();
    if (oauthRecord) {
        console.log(`手机号: ${oauthRecord.phone}`);
        console.log(`API URL: ${oauthRecord.api_url}`);
        console.log(`API Key: ${oauthRecord.api_key?.substring(0, 20)}...`);
        
        const verifyResult = await smsCode.verifyApi(oauthRecord.api_url, oauthRecord.api_key);
        
        if (verifyResult.success) {
            console.log(`状态: ✅ API 连接正常，余额: ${verifyResult.balance}`);
            console.log('\n可以尝试获取验证码:');
            console.log(`  await smsCode.fetchOAuthCode()`);
        } else {
            console.log(`状态: ❌ API 连接失败 - ${verifyResult.error}`);
        }
    } else {
        console.log('状态: ❌ 没有可用 OAuth 手机号');
        console.log('\n提示: 使用 import-phones.js --type=oauth 导入手机号');
    }
    
    // 4. 总结
    console.log('\n' + '='.repeat(60));
    console.log('测试总结');
    console.log('='.repeat(60));
    
    console.log(`
要完整测试验证码获取功能，需要:

1. 邮箱验证码:
   - 确保邮箱能收到 OpenAI 验证码邮件
   - 调用 emailCode.fetchCode(email, credentials)

2. PayPal 手机验证码:
   - 确保 API Key 有效且有余额
   - 确保手机号能收到短信
   - 调用 smsCode.fetchPayPalCode()

3. OAuth 手机验证码:
   - 确保 API Key 有效且有余额
   - 确保手机号能收到短信
   - 调用 smsCode.fetchOAuthCode()
`);
    
    await db.close();
}

testAll().catch(console.error);

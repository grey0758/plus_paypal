/**
 * 验证码模块测试脚本
 * 测试邮箱验证码、PayPal 手机验证码、OAuth 手机验证码
 * 
 * 使用方式:
 *   node test-codes.js                    # 测试所有模块
 *   node test-codes.js --email            # 仅测试邮箱
 *   node test-codes.js --paypal           # 仅测试 PayPal
 *   node test-codes.js --oauth            # 仅测试 OAuth
 */

require('dotenv').config();
const db = require('./database-module');
const emailCode = require('./email-code');
const smsCode = require('./sms-code');

// 解析命令行参数
function parseArgs() {
    const args = { email: true, paypal: true, oauth: true };
    const argv = process.argv.slice(2);
    
    for (const arg of argv) {
        if (arg === '--email') {
            args.paypal = false;
            args.oauth = false;
        } else if (arg === '--paypal') {
            args.email = false;
            args.oauth = false;
        } else if (arg === '--oauth') {
            args.email = false;
            args.paypal = false;
        }
    }
    
    return args;
}

// 测试邮箱验证码
async function testEmailCode() {
    console.log('\n' + '='.repeat(60));
    console.log('[测试] 邮箱验证码模块');
    console.log('='.repeat(60));
    
    // 从数据库获取可用邮箱
    const emailRecord = await db.getAvailableEmail();
    
    if (!emailRecord) {
        console.log('[测试] ❌ 没有可用的邮箱，请先在数据库中添加邮箱');
        console.log('[测试] SQL: INSERT INTO pool_emails (email, client_id, refresh_token) VALUES (...)');
        return null;
    }
    
    console.log(`[测试] 邮箱: ${emailRecord.email}`);
    console.log(`[测试] Client ID: ${emailRecord.client_id?.substring(0, 20)}...`);
    
    // 如果需要测试验证码，需要一个真实的邮箱地址
    // 这里只测试 API 连接
    console.log('[测试] 验证 API 连接...');
    
    const verifyResult = await emailCode.verifyApi(
        emailRecord.client_id,
        emailRecord.refresh_token
    );
    
    if (verifyResult.success) {
        console.log('[测试] ✅ API 连接正常');
        console.log('\n[提示] 要完整测试验证码获取，需要：');
        console.log('[提示] 1. 确保该邮箱能收到 OpenAI 的验证码邮件');
        console.log('[提示] 2. 调用 emailCode.fetchCode() 获取验证码');
        console.log('[提示] 3. 示例: await emailCode.fetchCode("test@test.com", { client_id, refresh_token })');
        return verifyResult;
    } else {
        console.log(`[测试] ❌ API 连接失败: ${verifyResult.message}`);
        return null;
    }
}

// 测试 PayPal 手机验证码
async function testPayPalCode() {
    console.log('\n' + '='.repeat(60));
    console.log('[测试] PayPal 手机验证码模块');
    console.log('='.repeat(60));
    
    // 从数据库获取可用手机号
    const phoneRecord = await db.getAvailablePayPalPhone();
    
    if (!phoneRecord) {
        console.log('[测试] ❌ 没有可用的 PayPal 手机号，请先导入手机号');
        console.log('[测试] 使用以下命令导入:');
        console.log('[测试]   node import-phones.js --type=paypal --file=phones.csv');
        console.log('[测试]');
        console.log('[测试] 或手动插入数据:');
        console.log('[测试]   INSERT INTO paypal_phones (phone, api_key, api_url, country)');
        console.log('[测试]   VALUES ("+447911123456", "your_api_key", "https://api.xxx.com", "gb")');
        return null;
    }
    
    console.log(`[测试] 手机号: ${phoneRecord.phone}`);
    console.log(`[测试] API Key: ${phoneRecord.api_key?.substring(0, 20)}...`);
    console.log(`[测试] API URL: ${phoneRecord.api_url}`);
    console.log(`[测试] 国家: ${phoneRecord.country}`);
    
    // 验证 API 连接
    console.log('[测试] 验证 API 连接...');
    
    const verifyResult = await smsCode.verifyApi(phoneRecord.api_url, phoneRecord.api_key);
    
    if (verifyResult.success) {
        console.log(`[测试] ✅ API 连接正常，余额: ${verifyResult.balance}`);
        
        console.log('\n[提示] 要完整测试验证码获取，需要：');
        console.log('[提示] 1. 确保手机号能收到验证码短信');
        console.log('[提示] 2. 调用 smsCode.fetchPayPalCode() 获取验证码');
        console.log('[提示] 3. 示例: await smsCode.fetchPayPalCode({ country: "gb" })');
        return verifyResult;
    } else {
        console.log(`[测试] ❌ API 连接失败: ${verifyResult.error}`);
        return null;
    }
}

// 测试 OAuth 手机验证码
async function testOAuthCode() {
    console.log('\n' + '='.repeat(60));
    console.log('[测试] OAuth 手机验证码模块');
    console.log('='.repeat(60));
    
    // 从数据库获取可用手机号
    const phoneRecord = await db.getAvailableOAuthPhone();
    
    if (!phoneRecord) {
        console.log('[测试] ❌ 没有可用的 OAuth 手机号，请先导入手机号');
        console.log('[测试] 使用以下命令导入:');
        console.log('[测试]   node import-phones.js --type=oauth --file=phones.csv');
        console.log('[测试]');
        console.log('[测试] 或手动插入数据:');
        console.log('[测试]   INSERT INTO oauth_phones (phone, api_key, api_url, country)');
        console.log('[测试]   VALUES ("+1234567890", "your_api_key", "https://api.xxx.com", "us")');
        return null;
    }
    
    console.log(`[测试] 手机号: ${phoneRecord.phone}`);
    console.log(`[测试] API Key: ${phoneRecord.api_key?.substring(0, 20)}...`);
    console.log(`[测试] API URL: ${phoneRecord.api_url}`);
    console.log(`[测试] 国家: ${phoneRecord.country}`);
    
    // 验证 API 连接
    console.log('[测试] 验证 API 连接...');
    
    const verifyResult = await smsCode.verifyApi(phoneRecord.api_url, phoneRecord.api_key);
    
    if (verifyResult.success) {
        console.log(`[测试] ✅ API 连接正常，余额: ${verifyResult.balance}`);
        
        console.log('\n[提示] 要完整测试验证码获取，需要：');
        console.log('[提示] 1. 确保手机号能收到验证码短信');
        console.log('[提示] 2. 调用 smsCode.fetchOAuthCode() 获取验证码');
        console.log('[提示] 3. 示例: await smsCode.fetchOAuthCode({ country: "us" })');
        return verifyResult;
    } else {
        console.log(`[测试] ❌ API 连接失败: ${verifyResult.error}`);
        return null;
    }
}

// 显示数据库统计
async function showDbStats() {
    console.log('\n' + '='.repeat(60));
    console.log('[统计] 数据库资源统计');
    console.log('='.repeat(60));
    
    try {
        // 邮箱统计
        const emailRows = await db.query('SELECT COUNT(*) as total, SUM(registered) as registered FROM pool_emails');
        console.log(`[统计] 邮箱总数: ${emailRows[0]?.total || 0}`);
        console.log(`[统计] 已注册: ${emailRows[0]?.registered || 0}`);
        console.log(`[统计] 可用: ${(emailRows[0]?.total || 0) - (emailRows[0]?.registered || 0)}`);
        
        // PayPal 手机号统计
        const paypalStats = await db.getPayPalPhoneStats();
        console.log('\n[统计] PayPal 手机号:');
        for (const s of paypalStats) {
            console.log(`  ${s.status}: ${s.count}`);
        }
        
        // OAuth 手机号统计
        const oauthStats = await db.getOAuthPhoneStats();
        console.log('\n[统计] OAuth 手机号:');
        for (const s of oauthStats) {
            console.log(`  ${s.status}: ${s.count}`);
        }
        
    } catch (error) {
        console.log(`[统计] 获取统计失败: ${error.message}`);
    }
}

// 主函数
async function main() {
    console.log('='.repeat(60));
    console.log('验证码模块测试');
    console.log('='.repeat(60));
    
    const args = parseArgs();
    
    try {
        // 显示数据库统计
        await showDbStats();
        
        // 测试邮箱验证码
        if (args.email) {
            await testEmailCode();
        }
        
        // 测试 PayPal 手机验证码
        if (args.paypal) {
            await testPayPalCode();
        }
        
        // 测试 OAuth 手机验证码
        if (args.oauth) {
            await testOAuthCode();
        }
        
        console.log('\n' + '='.repeat(60));
        console.log('测试完成');
        console.log('='.repeat(60));
        
    } catch (error) {
        console.error('\n[错误]', error.message);
        console.error(error.stack);
    } finally {
        await db.close();
    }
}

// 直接运行
if (require.main === module) {
    main().catch(console.error);
}

module.exports = {
    testEmailCode,
    testPayPalCode,
    testOAuthCode,
    showDbStats
};

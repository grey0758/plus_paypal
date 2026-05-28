/**
 * GPT PayPal Module - 测试脚本
 * 
 * 从数据库获取邮箱并运行完整流程
 */

require('dotenv').config();
const { runLoginAndCheckout } = require('./index');
const db = require('../db');

async function testLoginAndCheckout() {
    console.log('='.repeat(60));
    console.log('[Test] 登录 + 生成 PayPal 长链接');
    console.log('='.repeat(60));
    
    try {
        // 1. 获取可用邮箱
        console.log('\n[Step 1] 从数据库获取邮箱...');
        const emailData = await db.getAvailableEmail();
        
        if (!emailData) {
            console.error('[错误] 没有可用的邮箱');
            return;
        }
        
        const { email, password, client_id, refresh_token } = emailData;
        console.log(`[Step 1] 邮箱: ${email}`);
        console.log(`[Step 1] 有密码: ${password ? '是' : '否'}`);
        console.log(`[Step 1] 有API凭证: ${client_id && refresh_token ? '是' : '否'}`);
        
        if (!client_id || !refresh_token) {
            console.error('[错误] 缺少 API 凭证');
            return;
        }
        
        // 2. 锁定邮箱
        console.log('\n[Step 2] 锁定邮箱...');
        await db.lockEmail(email, `gpt-pay-${process.pid}`);
        console.log('[Step 2] 邮箱已锁定');
        
        // 3. 运行完整流程
        console.log('\n[Step 3] 开始流程...');
        const result = await runLoginAndCheckout(email, {
            emailCredentials: { client_id, refresh_token },
            password: password || ''
        });
        
        console.log('\n' + '='.repeat(60));
        if (result.success) {
            console.log('[结果] ✅ 成功!');
            console.log(`[结果] PayPal URL: ${result.checkout?.url}`);
        } else {
            console.error('[结果] ❌ 失败!');
            console.error(`[结果] 错误: ${result.error}`);
        }
        console.log('='.repeat(60));
        
    } catch (error) {
        console.error('[错误]', error.message);
    } finally {
        await db.close();
        console.log('\n[测试] 完成');
    }
}

// 直接运行
if (require.main === module) {
    testLoginAndCheckout().catch(console.error);
}

module.exports = { testLoginAndCheckout };

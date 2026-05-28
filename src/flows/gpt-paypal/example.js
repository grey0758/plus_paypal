/**
 * GPT PayPal Module - 使用示例
 * 
 * 演示如何使用整合后的模块
 */

require('dotenv').config();
const { runLoginAndCheckout } = require('./index');
const db = require('../db');

/**
 * 示例1: 从数据库获取邮箱并运行完整流程
 */
async function exampleFromDatabase() {
    console.log('='.repeat(60));
    console.log('[示例1] 从数据库获取邮箱并运行完整流程');
    console.log('='.repeat(60));
    
    try {
        // 1. 获取可用邮箱
        const emailData = await db.getAvailableEmail();
        
        if (!emailData) {
            console.error('[错误] 没有可用的邮箱');
            return;
        }
        
        const { email, password, client_id, refresh_token } = emailData;
        console.log(`[邮箱] ${email}`);
        
        // 2. 锁定邮箱
        await db.lockEmail(email, `gpt-pay-${process.pid}`);
        console.log('[锁定] 邮箱已锁定');
        
        // 3. 运行完整流程
        const result = await runLoginAndCheckout(email, {
            emailCredentials: { client_id, refresh_token },
            password: password || ''
        });
        
        if (result.success) {
            console.log('\n✅ 成功!');
            console.log(`PayPal URL: ${result.checkout?.url}`);
        } else {
            console.error('\n❌ 失败:', result.error);
        }
        
    } finally {
        await db.close();
    }
}

/**
 * 示例2: 使用指定邮箱运行
 */
async function exampleWithEmail() {
    console.log('='.repeat(60));
    console.log('[示例2] 使用指定邮箱运行');
    console.log('='.repeat(60));
    
    const email = 'test@example.com';
    const credentials = {
        client_id: 'your_client_id',
        refresh_token: 'your_refresh_token'
    };
    
    const result = await runLoginAndCheckout(email, {
        emailCredentials: credentials,
        password: 'optional_password'
    });
    
    if (result.success) {
        console.log('\n✅ 成功!');
        console.log('PayPal URL:', result.checkout?.url);
    }
}

/**
 * 示例3: 单独使用 Checkout 功能
 */
async function exampleCheckoutOnly() {
    console.log('='.repeat(60));
    console.log('[示例3] 单独使用 Checkout 功能');
    console.log('='.repeat(60));
    
    const { BrowserChannel, createCheckoutSession, fetchSessionFromNewTab } = require('./index');
    
    const channel = await BrowserChannel.open({
        scope: 'openai',
        startUrl: 'https://chatgpt.com'
    });
    
    const page = await channel.getPage();
    
    // 假设已经登录，直接获取 session
    const sessionData = await fetchSessionFromNewTab(page);
    
    if (sessionData?.accessToken) {
        // 创建 Checkout
        const checkoutData = await createCheckoutSession(page, sessionData.accessToken);
        console.log('PayPal URL:', checkoutData?.url);
    }
    
    await channel.close();
}

/**
 * 示例4: 查看数据库中的记录
 */
async function exampleViewRecords() {
    console.log('='.repeat(60));
    console.log('[示例4] 查看数据库中的记录');
    console.log('='.repeat(60));
    
    try {
        // 查看所有已创建的 Checkout 数据（从 flow1_sessions）
        const [rows] = await db.getPool().execute(`
            SELECT email, checkout_session_id, checkout_url, checkout_ui_mode, checkout_status, created_at
            FROM flow1_sessions
            WHERE checkout_session_id IS NOT NULL AND checkout_session_id != ''
            ORDER BY created_at DESC
            LIMIT 10
        `);

        console.log('\nCheckout 数据 (flow1_sessions):');
        rows.forEach(row => {
            console.log(`  ${row.email} | ${row.checkout_ui_mode} | ${row.checkout_status} | ${row.created_at}`);
        });
        
    } finally {
        await db.close();
    }
}

// 运行示例
async function main() {
    // 选择要运行的示例
    await exampleViewRecords();
}

main().catch(console.error);

/**
 * 测试脚本：验证重构后的 gpt-login.js 流程
 * 运行方式: node test-gpt-login.js
 */

require('dotenv').config();
const gptLogin = require('./src/flows/gpt-login');
const db = require('./src/core/db');

async function main() {
    console.log('============================================================');
    console.log('gpt-login.js 重构验证测试（从数据库池获取邮箱和凭证）');
    console.log('============================================================\n');

    const result = await gptLogin.runLoginFlow(null, {
        browserMode: 'whitelist',
        browserLabel: 'us'
    });

    console.log('\n============================================================');
    console.log('结果:');
    console.log(JSON.stringify({
        success: result.success,
        email: result.email,
        sessionId: result.sessionId,
        hasSession: !!result.session,
        hasAccessToken: !!(result.session?.accessToken),
        hasSessionToken: !!(result.session?.sessionToken),
        plan: result.session?.account?.planType,
        expires: result.session?.expires,
        error: result.error || null
    }, null, 2));

    // 验证数据库
    const flowRecord = db.getFlow1SessionByEmail(result.email);
    if (flowRecord) {
        console.log('\n数据库 flow1_sessions 验证:');
        console.log(`  email: ${flowRecord.email}`);
        console.log(`  status: ${flowRecord.status}`);
        console.log(`  email_status: ${flowRecord.email_status}`);
        console.log(`  access_token: ${(flowRecord.access_token || '').length} chars`);
        console.log(`  refresh_token: ${(flowRecord.refresh_token || '').length} chars`);
        console.log(`  expires_at: ${flowRecord.expires_at}`);
        console.log(`  user_id: ${flowRecord.user_id}`);
        console.log(`  chatgpt_plan_type: ${flowRecord.chatgpt_plan_type}`);
        console.log(`  checkout_session_id: ${flowRecord.checkout_session_id || '(未创建)'}`);
        console.log(`  paypal_long_url: ${flowRecord.paypal_long_url || '(未创建)'}`);
    } else {
        console.log('\n数据库: 未找到 flow1_sessions 记录');
    }

    await db.close();
    process.exit(result.success ? 0 : 1);
}

main().catch(e => {
    console.error('测试异常:', e.message);
    process.exit(1);
});

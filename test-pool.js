/**
 * 测试登录模块 - 从数据库获取邮箱并测试
 */

require('dotenv').config();
const { runLoginFlow } = require('./gpt-login');
const db = require('./db');

async function testWithPoolEmail() {
    console.log('='.repeat(60));
    console.log('[Test] 从数据库获取邮箱并测试登录流程');
    console.log('='.repeat(60));
    
    try {
        // 1. 从数据库获取可用邮箱
        console.log('\n[Step 1] 从数据库获取可用邮箱...');
        const emailData = await db.getAvailableEmail();
        
        if (!emailData) {
            console.error('[Step 1] ❌ 没有可用的邮箱资产');
            console.error('[Step 1] 请确保 pool_emails 表中有可用的邮箱记录');
            return;
        }
        
        const { id, email, password, client_id, refresh_token } = emailData;
        
        console.log(`[Step 1] ✅ 获取到邮箱: ${email}`);
        console.log(`[Step 1] 邮箱ID: ${id}`);
        console.log(`[Step 1] 有密码: ${password ? '是 (已隐藏)' : '否'}`);
        console.log(`[Step 1] 有API凭证: ${client_id && refresh_token ? '是' : '否'}`);
        
        // 2. 锁定邮箱
        console.log('\n[Step 2] 锁定邮箱...');
        await db.lockEmail(email, `test-${process.pid}`);
        console.log('[Step 2] ✅ 邮箱已锁定');
        
        // 3. 检查 API 凭证
        if (!client_id || !refresh_token) {
            console.error('\n[Error] ❌ 缺少 wyx66 API 凭证');
            console.error('[Error] 请确保邮箱有 client_id 和 refresh_token');
            await db.unlockEmail(email);
            return;
        }
        
        // 4. 生成会话ID
        const sessionId = `test-${Date.now()}`;
        
        // 5. 运行登录流程
        console.log('\n[Step 3] 开始登录测试...');
        console.log('='.repeat(60));
        
        const result = await runLoginFlow(email, {
            emailCredentials: {
                client_id,
                refresh_token
            },
            password: password || '',  // 传递密码
            proxyUrl: '',
            region: 'US',
            sessionId
        });
        
        console.log('='.repeat(60));
        
        // 6. 处理结果
        if (result.success) {
            console.log('\n[Result] ✅ 登录成功!');
            console.log(`[Result] 用户: ${result.token?.user?.name || result.token?.user?.email}`);
            console.log(`[Result] Plan: ${result.token?.account?.planType || 'N/A'}`);
            console.log(`[Result] AccessToken 长度: ${result.token?.accessToken?.length || 0}`);
            console.log(`[Result] SessionToken 长度: ${result.token?.sessionToken?.length || 0}`);
            console.log(`[Result] 协议文件: ${result.exportPath}`);
        } else {
            console.error('\n[Result] ❌ 登录失败!');
            console.error(`[Result] 错误: ${result.error}`);
        }
        
    } catch (error) {
        console.error('\n[Error] 测试过程出错:', error.message);
        console.error(error.stack);
    } finally {
        await db.close();
        console.log('\n[Test] 数据库连接已关闭');
    }
}

// 直接运行
if (require.main === module) {
    testWithPoolEmail().catch(console.error);
}

module.exports = { testWithPoolEmail };

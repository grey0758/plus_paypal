/**
 * 完整流程测试脚本
 * 测试从数据库获取邮箱 -> 登录 GPT -> 保存 Token 的完整流程
 */

require('dotenv').config();
const { loginWithEmail } = require('./index');
const db = require('./db');
const emailApi = require('./wyx66-email');
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');

/**
 * 测试数据库连接
 */
async function testDatabase() {
    console.log('\n' + '='.repeat(60));
    console.log('[Test] 数据库连接测试');
    console.log('='.repeat(60));
    
    try {
        const rows = await db.query('SELECT 1 as test');
        console.log('[Test] ✅ 数据库连接成功');
        return true;
    } catch (error) {
        console.error('[Test] ❌ 数据库连接失败:', error.message);
        return false;
    }
}

/**
 * 测试邮箱 API
 */
async function testEmailApi(email, clientId, refreshToken) {
    console.log('\n' + '='.repeat(60));
    console.log('[Test] wyx66 邮件 API 测试');
    console.log('='.repeat(60));
    
    if (!email || !clientId || !refreshToken) {
        console.log('[Test] 跳过: 缺少参数');
        return null;
    }
    
    console.log(`[Test] 邮箱: ${email}`);
    console.log(`[Test] API: ${process.env.IMAP_API_BASE || 'https://app.wyx66.com'}`);
    
    try {
        console.log('[Test] 开始获取验证码 (最多等待 30 秒)...');
        const startTime = Date.now();
        
        const code = await emailApi.fetchEmailCode({
            email,
            clientId,
            refreshToken,
            maxRetries: 6,
            interval: 5000
        });
        
        const elapsed = (Date.now() - startTime) / 1000;
        console.log(`[Test] ✅ 获取到验证码: ${code} (耗时: ${elapsed.toFixed(1)}s)`);
        return code;
    } catch (error) {
        console.log(`[Test] ⚠️ 获取验证码失败: ${error.message}`);
        console.log('[Test] 这可能是因为收件箱中没有新邮件');
        return null;
    }
}

/**
 * 测试浏览器连接
 */
async function testBrowser() {
    console.log('\n' + '='.repeat(60));
    console.log('[Test] BitBrowser 连接测试');
    console.log('='.repeat(60));
    
    try {
        console.log('[Test] 正在打开浏览器...');
        
        // 使用 BrowserChannel 打开浏览器（支持 us/jp 地区和 IP 验证）
        const channel = await BrowserChannel.open({
            proxy: true,           // 自动获取代理
            region: 'US',          // 地区: US/JP
            verifyProxy: true,     // 验证代理 IP
            startUrl: 'https://chatgpt.com'
        });
        
        console.log(`[Test] 浏览器已打开，窗口ID: ${channel.windowId}`);
        
        if (channel.proxyIpInfo) {
            console.log(`[Test] 代理 IP: ${channel.proxyIpInfo.ip}`);
            console.log(`[Test] 代理地区: ${channel.region}`);
        }
        
        // 创建测试页面
        const page = await channel.newPage();
        await page.goto('https://www.google.com', { timeout: 30000 });
        
        const title = await page.title();
        console.log(`[Test] 页面标题: ${title}`);
        
        // 关闭浏览器
        await channel.close();
        console.log('[Test] 浏览器测试完成');
        
        return true;
    } catch (error) {
        console.error('[Test] 浏览器测试失败:', error.message);
        
        if (error.message.includes('ECONNREFUSED')) {
            console.error('[Test] 请确保 BitBrowser 已启动并运行在默认端口 (54345)');
        }
        
        return false;
    }
}

/**
 * 测试完整登录流程（不发送验证码）
 */
async function testLoginFlow(email, clientId, refreshToken) {
    console.log('\n' + '='.repeat(60));
    console.log('[Test] 完整登录流程测试');
    console.log('='.repeat(60));
    
    if (!email || !clientId || !refreshToken) {
        console.log('[Test] 跳过: 缺少邮箱凭证');
        console.log('[Test] 用法: node test.js login email clientId refreshToken');
        return null;
    }
    
    console.log(`[Test] 邮箱: ${email}`);
    
    try {
        const result = await loginWithEmail(email, {
            client_id: clientId,
            refresh_token: refreshToken
        });
        
        if (result.success) {
            console.log('[Test] ✅ 登录成功!');
            console.log(`[Test] Account ID: ${result.token.chatgpt_account_id}`);
            console.log(`[Test] Plan: ${result.token.chatgpt_plan_type}`);
            return result;
        } else {
            console.error(`[Test] ❌ 登录失败: ${result.error}`);
            console.error(`[Test] Error Code: ${result.errorCode}`);
            return null;
        }
    } catch (error) {
        console.error('[Test] ❌ 测试过程出错:', error.message);
        return null;
    }
}

/**
 * 测试数据库操作
 */
async function testDbOperations() {
    console.log('\n' + '='.repeat(60));
    console.log('[Test] 数据库操作测试');
    console.log('='.repeat(60));
    
    const testEmail = `test_${Date.now()}@example.com`;
    const testSessionId = `test_session_${Date.now()}`;
    
    try {
        // 测试创建会话
        const sessionId = await db.createLoginSession(testEmail, testSessionId);
        console.log(`[Test] ✅ 创建会话成功: ${testSessionId}`);
        
        // 测试更新会话状态
        await db.updateSessionStatus(testSessionId, 'in_progress');
        console.log('[Test] ✅ 更新会话状态成功');
        
        // 测试记录步骤
        await db.logLoginStep(testSessionId, 'test_step', 1, 'running', '测试步骤');
        console.log('[Test] ✅ 记录步骤成功');
        
        // 测试操作日志
        await db.logOperation('info', 'test', 'test_operation', '测试日志');
        console.log('[Test] ✅ 操作日志记录成功');
        
        // 测试保存 Token
        await db.saveAccessToken(testEmail, {
            access_token: 'test_access_token_' + Date.now(),
            refresh_token: 'test_refresh_token_' + Date.now(),
            id_token: 'test_id_token_' + Date.now(),
            expires_in: 3600
        }, testSessionId);
        console.log('[Test] ✅ 保存 Token 成功');
        
        // 测试获取 Token
        const token = await db.getAccessToken(testEmail);
        console.log(`[Test] ✅ 获取 Token 成功: ${token ? '存在' : '不存在'}`);
        
        // 测试错误快照
        await db.saveErrorSnapshot(
            testSessionId,
            'test_step',
            '测试错误',
            'TEST_ERROR',
            '<html><body>Test Error</body></html>',
            null,
            { url: 'https://test.com' }
        );
        console.log('[Test] ✅ 保存错误快照成功');
        
        console.log('[Test] ✅ 数据库操作测试全部通过');
        return true;
    } catch (error) {
        console.error('[Test] ❌ 数据库操作测试失败:', error.message);
        return false;
    }
}

/**
 * 显示测试帮助
 */
function showHelp() {
    console.log(`
GPT 登录系统 - 测试脚本
=========================

用法:
  node test.js [命令] [参数]

命令:
  all                   运行所有测试
  db                    测试数据库连接
  email [参数]          测试邮件 API
  browser               测试浏览器连接
  login [参数]          测试完整登录流程
  operations            测试数据库操作

参数:
  email       邮箱地址
  clientId    wyx66 API client_id
  refreshToken wyx66 API refresh_token

示例:
  # 运行所有测试
  node test.js all
  
  # 测试数据库
  node test.js db
  
  # 测试邮件 API
  node test.js email user@outlook.com clientId refreshToken
  
  # 测试完整登录
  node test.js login user@outlook.com clientId refreshToken
  
  # 测试数据库操作
  node test.js operations
`);
}

/**
 * 主测试函数
 */
async function main() {
    const args = process.argv.slice(2);
    const command = args[0] || 'all';
    
    console.log('='.repeat(60));
    console.log('GPT 登录系统 - 测试脚本');
    console.log(`时间: ${new Date().toISOString()}`);
    console.log('='.repeat(60));
    
    let successCount = 0;
    let totalCount = 0;
    
    const runTest = async (name, testFn) => {
        totalCount++;
        try {
            const result = await testFn();
            if (result !== false && result !== null) {
                successCount++;
            }
        } catch (error) {
            console.error(`[${name}] 测试出错:`, error.message);
        }
    };
    
    switch (command) {
        case 'all':
            await runTest('Database', testDatabase);
            await runTest('DB Operations', testDbOperations);
            await runTest('Browser', testBrowser);
            
            if (args[1]) {
                await runTest('Email API', () => testEmailApi(args[1], args[2], args[3]));
                await runTest('Login Flow', () => testLoginFlow(args[1], args[2], args[3]));
            }
            break;
            
        case 'db':
            await runTest('Database', testDatabase);
            break;
            
        case 'email':
            await runTest('Email API', () => testEmailApi(args[1], args[2], args[3]));
            break;
            
        case 'browser':
            await runTest('Browser', testBrowser);
            break;
            
        case 'login':
            await runTest('Login Flow', () => testLoginFlow(args[1], args[2], args[3]));
            break;
            
        case 'operations':
            await runTest('DB Operations', testDbOperations);
            break;
            
        case 'help':
        default:
            showHelp();
            break;
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('测试完成');
    console.log(`通过: ${successCount}/${totalCount}`);
    console.log('='.repeat(60));
    
    await db.close();
    process.exit(successCount === totalCount ? 0 : 1);
}

if (require.main === module) {
    main();
}

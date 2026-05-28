/**
 * GPT 登录系统主入口
 * 
 * 基于之前的 oauth_login.js 项目
 * 自动兼容注册和登录流程，通过 wremail 邮件 API 获取验证码
 * 
 * 使用方式:
 *   node index.js <命令> [参数]
 * 
 * 命令:
 *   login <邮箱>          使用指定邮箱登录
 *   pool                  从邮箱池获取并登录
 *   batch [数量]          批量登录 (默认5个)
 *   test:email [邮箱]     测试邮件 API
 *   test:browser          测试浏览器连接
 *   help                  显示帮助信息
 */

require('dotenv').config();
const { runLoginFlow, exportProtocolFile } = require('./src/flows/gpt-login');
const db = require('./src/core/db');
const { BrowserChannel } = require('./src/browser/bitbrowser-module/browser-channel');
const wremail = require('./src/services/wremail');
const driver = require('./src/browser/driver');
const errorTracker = require('./src/core/error-tracker');

// 全局错误处理
process.on('uncaughtException', (err) => {
    console.error('[全局] 未捕获异常:', err.message);
    console.error(err.stack);
});

process.on('unhandledRejection', (reason, promise) => {
    console.error('[全局] 未处理的 Promise 拒绝:', reason);
});

/**
 * 从数据库获取可用邮箱并登录
 */
async function loginFromPool() {
    console.log('[Main] 正在从数据库获取可用邮箱...');
    
    try {
        // 获取可用邮箱
        const emailData = await db.getAvailableEmail();
        
        if (!emailData) {
            console.log('[Main] 没有可用的邮箱资产');
            return null;
        }
        
        const { id, email, password, client_id, refresh_token } = emailData;
        
        console.log(`[Main] 获取到邮箱: ${email}`);
        
        // 锁定邮箱
        await db.lockEmail(email, `process-${process.pid}`);
        
        // 生成会话ID
        const sessionId = `gpt-login-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        
        // 创建会话
        await db.createLoginSession(email, sessionId);
        await db.updateSessionStatus(sessionId, 'in_progress');
        
        // 记录操作
        await db.logOperation('info', 'main', 'login_start', `开始登录: ${email}`, { sessionId });
        
        // 执行登录
        const result = await runLoginFlow(email, {
            emailCredentials: {
                client_id,
                refresh_token
            },
            proxyUrl: '',
            region: 'US',
            sessionId
        });
        
        if (result.success) {
            console.log('[Main] 登录成功!');
            return result;
        } else {
            console.error(`[Main] 登录失败: ${result.error}`);
            await db.updateSessionStatus(sessionId, 'failed', result.error, 'LOGIN_FAILED');
            return result;
        }
    } catch (error) {
        console.error('[Main] 登录过程出错:', error.message);
        throw error;
    }
}

/**
 * 使用指定邮箱登录
 */
async function loginWithEmail(email, emailCredentials, proxyUrl = '') {
    const sessionId = `gpt-login-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    
    console.log('='.repeat(60));
    console.log('[Main] 开始登录');
    console.log(`[Main] 邮箱: ${email}`);
    console.log(`[Main] 会话ID: ${sessionId}`);
    console.log('='.repeat(60));
    
    try {
        // 创建会话
        await db.createLoginSession(email, sessionId);
        await db.updateSessionStatus(sessionId, 'in_progress');
        
        // 执行登录
        const result = await runLoginFlow(email, {
            emailCredentials,
            proxyUrl,
            region: 'US',
            sessionId
        });
        
        if (result.success) {
            // 保存 Token 到数据库（统一到 flow1_sessions）
            if (result.token) {
                await db.saveFlow1Session(email, result.token, sessionId, {
                    accessToken: result.token.access_token || '',
                    refreshToken: result.token.refresh_token || '',
                    idToken: result.token.id_token || '',
                    expiresAt: result.token.expires_at || null,
                    expiresIn: result.token.expires_in || null,
                    userData: JSON.stringify(result.token),
                    emailStatus: 'registered',
                    status: 'completed',
                    step: 'login_done'
                });
            }

            // 标记邮箱已注册
            await db.markEmailRegistered(email);
            
            // 导出协议文件
            const exportPath = exportProtocolFile(email, result.token);
            
            // 更新会话
            await db.updateSessionStatus(sessionId, 'completed');
            
            console.log('='.repeat(60));
            console.log('[Main] 登录成功!');
            console.log(`[Main] 协议文件: ${exportPath}`);
            console.log('='.repeat(60));
            
            return result;
        } else {
            await db.updateSessionStatus(sessionId, 'failed', result.error, 'LOGIN_FAILED');
            console.error(`[Main] 登录失败: ${result.error}`);
            return result;
        }
    } catch (error) {
        console.error('[Main] 登录出错:', error.message);
        await db.updateSessionStatus(sessionId, 'failed', error.message, 'ERROR');
        throw error;
    }
}

/**
 * 测试邮件 API
 */
async function testEmailApi() {
    console.log('[Test] 测试 wremail 邮件 API...');
    
    const testEmail = process.argv[2] || 'test@example.com';
    const clientId = process.env.POOL_EMAIL_CLIENT_ID;
    const refreshToken = process.env.POOL_EMAIL_REFRESH_TOKEN;
    
    if (!clientId || !refreshToken) {
        console.error('[Test] 缺少 wremail API 凭证');
        console.error('[Test] 请设置环境变量 POOL_EMAIL_CLIENT_ID 和 POOL_EMAIL_REFRESH_TOKEN');
        return;
    }
    
    try {
        const result = await wremail.getCode(testEmail, clientId, refreshToken, (round) => {
            if (round % 10 === 0) console.log(`[Test] 轮询 ${round}...`);
        });
        
        if (result) {
            console.log(`[Test] 获取到验证码: ${result.code}`);
        } else {
            console.log('[Test] 未获取到验证码');
        }
    } catch (error) {
        console.error(`[Test] 获取验证码失败: ${error.message}`);
    }
}

/**
 * 测试浏览器连接
 */
async function testBrowser() {
    console.log('[Test] 测试 BitBrowser 连接...');
    
    try {
        const channel = await BrowserChannel.open({
            proxy: true,
            region: 'US',
            verifyProxy: true,
            startUrl: 'https://chatgpt.com'
        });
        
        console.log(`[Test] 浏览器已打开，窗口ID: ${channel.windowId}`);
        
        if (channel.proxyIpInfo) {
            console.log(`[Test] 代理 IP: ${channel.proxyIpInfo.ip}`);
            console.log(`[Test] 代理地区: ${channel.region}`);
        }
        
        await channel.close();
        console.log('[Test] 浏览器已关闭');
    } catch (error) {
        console.error(`[Test] 浏览器连接失败: ${error.message}`);
    }
}

/**
 * 批量登录
 */
async function batchLogin(count = 5) {
    console.log(`[Batch] 开始批量登录 (${count} 个)`);
    
    const results = [];
    
    for (let i = 0; i < count; i++) {
        console.log(`\n[Batch] 处理第 ${i + 1}/${count} 个账号...`);
        
        try {
            const result = await loginFromPool();
            results.push(result);
            
            // 间隔
            if (i < count - 1) {
                await new Promise(r => setTimeout(r, 5000));
            }
        } catch (error) {
            console.error(`[Batch] 第 ${i + 1} 个账号失败: ${error.message}`);
            results.push({ success: false, error: error.message });
        }
    }
    
    // 统计
    const success = results.filter(r => r && r.success).length;
    const failed = results.filter(r => !r || !r.success).length;
    
    console.log('\n' + '='.repeat(60));
    console.log('[Batch] 批量登录完成');
    console.log(`[Batch] 成功: ${success}/${count}`);
    console.log(`[Batch] 失败: ${failed}/${count}`);
    console.log('='.repeat(60));
    
    return results;
}

/**
 * 统一流程编排器入口
 */
async function runOrchestrator() {
    const orch = require('./orchestrator');
    const args = process.argv.slice(3); // 去掉 node index.js orch
    process.argv = ['node', 'orchestrator.js', ...args];
    await orch.main();
}

/**
 * 列出所有窗口状态
 */
async function listWindows() {
    errorTracker.logInfo('CLI', '=== 窗口状态 ===');
    const wins = await driver.listAll();
    if (wins.length === 0) {
        errorTracker.logInfo('CLI', '无运行中的窗口');
    } else {
        for (const w of wins) {
            const status = w.status === 'running' ? '运行中' : '已关闭';
            const error = w.isErrorKept ? ' [错误保持]' : '';
            errorTracker.logInfo('CLI', `  ${w.name} | ${status}${error} | id=${w.id} | proxy=${w.proxy || '(无)'}`);
        }
    }
    const stats = db.getFlow1Stats();
    errorTracker.logInfo('CLI', `Flow1 统计: 总=${stats.total} 完成=${stats.completed} 失败=${stats.failed} 进行中=${stats.inProgress}`);
    db.close();
}

/**
 * 标记错误已修复
 */
async function fixError(sessionId) {
    if (!sessionId) {
        console.error('请提供会话ID');
        console.error('用法: node index.js fix <sessionId>');
        return;
    }
    const session = db.getFlow1Session(sessionId);
    if (!session) {
        errorTracker.logError('CLI', `会话不存在: ${sessionId}`);
        return;
    }
    errorTracker.logInfo('CLI', `修复会话: ${session.email} (${sessionId})`);
    if (session.window_id) {
        driver.markFixed(session.window_id, 'manual');
    }
    errorTracker.markErrorFixed(sessionId, 'manual');
    db.close();
}

/**
 * 显示帮助信息
 */
function showHelp() {
    console.log(`
GPT 登录系统 - 使用说明
================================

基于之前的 oauth_login.js 项目
自动兼容注册和登录流程，通过 wremail 邮件 API 获取验证码

流程:
  1. 启动回调服务器 (localhost:1455)
  2. 打开浏览器并导航到 OAuth 授权页
  3. 输入邮箱 - 系统自动判断:
     - 已注册账号: 可能需要密码或直接验证码
     - 未注册账号: 自动进入注册流程
  4. 获取并提交邮箱验证码
  5. 等待 OAuth 回调获取 code
  6. 用 code 换取 access_token + refresh_token
  7. 返回完整的 Token Bundle

用法:
  node index.js <命令> [参数]

命令:
  login <邮箱> [clientId] [refreshToken]  使用指定邮箱登录
  pool                                   从邮箱池获取并登录
  batch [数量]                           批量登录 (默认5个)
  orch [参数]                            统一流程编排器 (orchestrator.js)
  list                                   列出所有窗口状态
  fix <sessionId>                        标记错误已修复，允许继续流程
  test:email [邮箱]                      测试邮件 API
  test:browser                           测试浏览器连接
  help                                   显示此帮助信息

环境变量配置 (.env):
  DB_HOST              数据库主机 (默认: localhost)
  DB_PORT              数据库端口 (默认: 3306)
  DB_USER              数据库用户名 (默认: root)
  DB_PASSWORD          数据库密码
  DB_NAME              数据库名称 (默认: plus_papay)
  
  BITBROWSER_API_URL  BitBrowser API 地址 (默认: http://127.0.0.1:54345)
  
  WREMAIL_API_BASE       wremail API 地址 (默认: http://wremail.cc)
  POOL_EMAIL_CLIENT_ID       wremail API client_id
  POOL_EMAIL_REFRESH_TOKEN   wremail API refresh_token

示例:
  # 使用指定邮箱登录
  node index.js login user@example.com clientId refreshToken
  
  # 从邮箱池登录
  node index.js pool
  
  # 批量登录 10 个
  node index.js batch 10
  
  # 测试邮件 API
  node index.js test:email test@example.com
  
  # 测试浏览器
  node index.js test:browser
`);
}

// 主入口
async function main() {
    const args = process.argv.slice(2);
    const command = args[0] || 'help';
    
    console.log(`[Main] 启动时间: ${new Date().toISOString()}`);
    console.log(`[Main] 命令: ${command}`);
    
    try {
        switch (command) {
            case 'login':
                if (!args[1]) {
                    console.error('请提供邮箱地址');
                    console.error('用法: node index.js login <邮箱> [clientId] [refreshToken]');
                    process.exit(1);
                }
                
                await loginWithEmail(
                    args[1],
                    {
                        client_id: args[2] || process.env.POOL_EMAIL_CLIENT_ID,
                        refresh_token: args[3] || process.env.POOL_EMAIL_REFRESH_TOKEN
                    }
                );
                break;
                
            case 'pool':
                await loginFromPool();
                break;
                
            case 'batch':
                const count = parseInt(args[1] || '5', 10);
                await batchLogin(count);
                break;
                
            case 'test:email':
                await testEmailApi();
                break;
                
            case 'test:browser':
                await testBrowser();
                break;

            case 'orch':
                // 统一流程编排器入口
                await runOrchestrator();
                break;

            case 'list':
                // 列出所有窗口状态
                await listWindows();
                break;

            case 'fix':
                // 标记错误已修复
                await fixError(args[1]);
                break;

            case 'help':
            default:
                showHelp();
                break;
        }
    } catch (error) {
        console.error('[Main] 错误:', error.message);
        if (process.env.DEBUG === 'true') {
            console.error(error.stack);
        }
        process.exit(1);
    } finally {
        // 关闭数据库连接
        await db.close();
    }
}

// 导出函数供外部调用
module.exports = {
    loginWithEmail,
    loginFromPool,
    batchLogin,
    testEmailApi,
    testBrowser,
    showHelp
};

// 直接运行时执行
if (require.main === module) {
    main();
}

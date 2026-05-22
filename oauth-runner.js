/**
 * OAuth 登录系统入口
 * 
 * 使用方式:
 *   node oauth-runner.js <命令> [参数]
 * 
 * 命令:
 *   login <邮箱>          使用指定邮箱登录
 *   pool                  从邮箱池获取并登录
 *   batch [数量]          批量登录 (默认5个)
 *   help                  显示帮助信息
 */

require('dotenv').config();
const { runOAuthFlow } = require('./oauth-module');
const db = require('./database-module');

// 全局错误处理
process.on('uncaughtException', (err) => {
    console.error('[全局] 未捕获异常:', err.message);
});

process.on('unhandledRejection', (reason) => {
    console.error('[全局] 未处理的 Promise 拒绝:', reason);
});

/**
 * 从邮箱池获取邮箱并登录
 */
async function loginFromPool() {
    console.log('[Main] 正在从数据库获取可用邮箱...');
    
    try {
        const emailData = await db.getAvailableEmail();
        
        if (!emailData) {
            console.log('[Main] 没有可用的邮箱资产');
            return null;
        }
        
        const { email, client_id, refresh_token } = emailData;
        console.log(`[Main] 获取到邮箱: ${email}`);
        
        // 锁定邮箱
        await db.lockEmail(email, `oauth-${process.pid}`);
        
        // 执行 OAuth 登录
        const result = await runOAuthFlow(email, {
            emailCredentials: {
                client_id,
                refresh_token
            },
            region: 'US'
        });
        
        // 标记已注册
        if (result.success) {
            await db.markEmailRegistered(email);
        }
        
        // 解锁邮箱
        await db.unlockEmail(email);
        
        return result;
        
    } catch (error) {
        console.error('[Main] 登录过程出错:', error.message);
        throw error;
    }
}

/**
 * 使用指定邮箱登录
 */
async function loginWithEmail(email, credentials, proxyUrl = '') {
    console.log('='.repeat(60));
    console.log('[Main] 开始 OAuth 登录');
    console.log(`[Main] 邮箱: ${email}`);
    console.log('='.repeat(60));
    
    try {
        const result = await runOAuthFlow(email, {
            emailCredentials: credentials,
            proxyUrl,
            region: 'US'
        });
        
        if (result.success) {
            console.log('='.repeat(60));
            console.log('[Main] OAuth 登录成功!');
            console.log(`[Main] CPA 文件: ${result.cpaFile}`);
            console.log(`[Main] sub2api 文件: ${result.sub2apiFile}`);
            console.log('='.repeat(60));
        } else {
            console.error(`[Main] OAuth 登录失败: ${result.error}`);
        }
        
        return result;
        
    } catch (error) {
        console.error('[Main] 登录出错:', error.message);
        throw error;
    }
}

/**
 * 批量登录
 */
async function batchLogin(count = 5) {
    console.log(`[Batch] 开始批量 OAuth 登录 (${count} 个)`);
    
    const results = [];
    
    for (let i = 0; i < count; i++) {
        console.log(`\n[Batch] 处理第 ${i + 1}/${count} 个账号...`);
        
        try {
            const result = await loginFromPool();
            results.push(result);
            
            if (i < count - 1) {
                await new Promise(r => setTimeout(r, 5000));
            }
        } catch (error) {
            console.error(`[Batch] 第 ${i + 1} 个账号失败: ${error.message}`);
            results.push({ success: false, error: error.message });
        }
    }
    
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
 * 显示帮助信息
 */
function showHelp() {
    console.log(`
OAuth 登录系统 - 使用说明
================================

功能:
  - BitBrowser 指纹浏览器（最强指纹模式）
  - 自动手机号验证
  - 邮箱验证码获取（wyx66 API）
  - CPA / sub2api 协议文件导出

流程:
  1. 启动回调服务器 (localhost:1455)
  2. 打开 BitBrowser 浏览器
  3. 导航到 OAuth 授权页
  4. 输入邮箱，获取验证码
  5. 自动处理手机验证（如需要）
  6. 确认授权，获取 code
  7. 用 code 换取 access_token + refresh_token
  8. 导出 CPA 和 sub2api 协议文件

用法:
  node oauth-runner.js <命令> [参数]

命令:
  login <邮箱> [clientId] [refreshToken] [proxyUrl]
                使用指定邮箱登录
  pool           从邮箱池获取并登录
  batch [数量]   批量登录 (默认5个)
  help           显示此帮助信息

环境变量 (.env):
  DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
  BITBROWSER_API_URL
  POOL_EMAIL_CLIENT_ID
  POOL_EMAIL_REFRESH_TOKEN
  OPENAI_PROXY

示例:
  # 使用指定邮箱登录
  node oauth-runner.js login user@example.com clientId refreshToken

  # 从邮箱池登录
  node oauth-runner.js pool

  # 批量登录 10 个
  node oauth-runner.js batch 10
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
                    showHelp();
                    process.exit(1);
                }
                
                await loginWithEmail(
                    args[1],
                    {
                        client_id: args[2] || process.env.POOL_EMAIL_CLIENT_ID,
                        refresh_token: args[3] || process.env.POOL_EMAIL_REFRESH_TOKEN
                    },
                    args[4] || process.env.OPENAI_PROXY || ''
                );
                break;
                
            case 'pool':
                await loginFromPool();
                break;
                
            case 'batch':
                const count = parseInt(args[1] || '5', 10);
                await batchLogin(count);
                break;
                
            case 'help':
            default:
                showHelp();
                break;
        }
    } catch (error) {
        console.error('[Main] 错误:', error.message);
        process.exit(1);
    } finally {
        await db.close();
    }
}

// 直接运行
if (require.main === module) {
    main();
}

module.exports = {
    loginWithEmail,
    loginFromPool,
    batchLogin,
    showHelp
};

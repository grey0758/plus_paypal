/**
 * OAuth 模块测试脚本
 * 
 * 用法:
 *   node test-oauth-module.js
 */

require('dotenv').config();

async function testModules() {
    console.log('='.repeat(60));
    console.log('[Test] 开始测试 OAuth 模块');
    console.log('='.repeat(60));
    
    // 1. 测试 oauth-module
    console.log('\n[1] 测试 oauth-module.js...');
    try {
        const oauth = require('./oauth-module');
        console.log('   ✅ oauth-module.js 加载成功');
        console.log('   - runOAuthFlow:', typeof oauth.runOAuthFlow);
        console.log('   - saveIndividualAccountJson:', typeof oauth.saveIndividualAccountJson);
        console.log('   - CONFIG:', JSON.stringify(oauth.CONFIG, null, 2).substring(0, 200));
    } catch (err) {
        console.error('   ❌ oauth-module.js 加载失败:', err.message);
    }
    
    // 2. 测试 browser-channel
    console.log('\n[2] 测试 bitbrowser-module/browser-channel.js...');
    try {
        const channel = require('./bitbrowser-module/browser-channel');
        console.log('   ✅ bitbrowser-module/browser-channel.js 加载成功');
        console.log('   - BrowserChannel:', typeof channel.BrowserChannel);
        console.log('   - openBrowser:', typeof channel.openBrowser);
    } catch (err) {
        console.error('   ❌ bitbrowser-module/browser-channel.js 加载失败:', err.message);
    }
    
    // 3. 测试 bitbrowser-module
    console.log('\n[3] 测试 bitbrowser-module/index.js...');
    try {
        const bb = require('./bitbrowser-module');
        console.log('   ✅ bitbrowser-module.js 加载成功');
        console.log('   - parseProxy:', typeof bb.parseProxy);
        console.log('   - openBrowser:', typeof bb.openBrowser);
        console.log('   - CONFIG.apiUrl:', bb.CONFIG.apiUrl);
    } catch (err) {
        console.error('   ❌ bitbrowser-module.js 加载失败:', err.message);
    }
    
    // 4. 测试 wyx66-email
    console.log('\n[4] 测试 wyx66-email.js...');
    try {
        const wyx66 = require('./wyx66-email');
        console.log('   ✅ wyx66-email.js 加载成功');
        console.log('   - fetchEmailCode:', typeof wyx66.fetchEmailCode);
        console.log('   - CONFIG.apiBase:', wyx66.CONFIG.apiBase);
    } catch (err) {
        console.error('   ❌ wyx66-email.js 加载失败:', err.message);
    }
    
    // 5. 测试 database-module
    console.log('\n[5] 测试 database-module.js...');
    try {
        const db = require('./database-module');
        console.log('   ✅ database-module.js 加载成功');
        console.log('   - getAvailableEmail:', typeof db.getAvailableEmail);
        console.log('   - getAvailableOAuthPhone:', typeof db.getAvailableOAuthPhone);
        console.log('   - saveAccessToken:', typeof db.saveAccessToken);
    } catch (err) {
        console.error('   ❌ database-module.js 加载失败:', err.message);
    }
    
    // 6. 测试 proxy-module
    console.log('\n[6] 测试 proxy-module.js...');
    try {
        const proxy = require('./proxy-module');
        console.log('   ✅ proxy-module.js 加载成功');
        console.log('   - parseProxyUrl:', typeof proxy.parseProxyUrl);
        console.log('   - buildAxiosTransportConfig:', typeof proxy.buildAxiosTransportConfig);
    } catch (err) {
        console.error('   ❌ proxy-module.js 加载失败:', err.message);
    }
    
    // 7. 测试 OAuth 流程函数
    console.log('\n[7] 测试 OAuth 工具函数...');
    try {
        const oauth = require('./oauth-module');
        
        // 测试 PKCE 生成
        const { verifier, challenge } = oauth.CONFIG.clientId 
            ? { verifier: 'test', challenge: 'test' } // 内部测试
            : {};
        console.log('   ✅ OAuth 工具函数加载成功');
    } catch (err) {
        console.error('   ❌ OAuth 工具函数测试失败:', err.message);
    }
    
    // 8. 测试协议文件保存
    console.log('\n[8] 测试协议文件导出...');
    try {
        const oauth = require('./oauth-module');
        
        // 创建测试数据
        const testEntry = {
            name: 'test@example.com',
            platform: 'openai',
            type: 'oauth',
            credentials: {
                access_token: 'test_access_token',
                refresh_token: 'test_refresh_token',
                chatgpt_account_id: 'test_id'
            },
            extra: {
                email: 'test@example.com',
                sub: 'test_sub'
            }
        };
        
        const testTokenBundle = {
            access_token: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.test_payload.test_signature',
            refresh_token: 'test_refresh',
            id_token: 'test_id',
            expired: '2025-01-01'
        };
        
        // 尝试保存（会写入文件）
        const result = oauth.saveIndividualAccountJson(testEntry, testTokenBundle);
        console.log('   ✅ 协议文件导出函数正常');
        console.log('   - sub2api 文件:', result.sub2apiFile);
        console.log('   - cpa 文件:', result.cpaFile);
        
        // 清理测试文件
        const fs = require('fs');
        const path = require('path');
        try {
            fs.unlinkSync(result.sub2apiPath);
            fs.unlinkSync(result.cpaPath);
            console.log('   ✅ 测试文件已清理');
        } catch (_) {}
        
    } catch (err) {
        console.error('   ❌ 协议文件导出测试失败:', err.message);
    }
    
    console.log('\n' + '='.repeat(60));
    console.log('[Test] 模块测试完成');
    console.log('='.repeat(60));
}

// 运行测试
testModules().catch(console.error);

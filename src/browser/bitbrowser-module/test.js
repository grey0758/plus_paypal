/**
 * BitBrowser Module - 测试文件
 */

require('dotenv').config();
const assert = require('assert');

const bitbrowser = require('./index');

/**
 * 测试: parseProxy 函数
 */
async function testParseProxy() {
    console.log('\n[测试] parseProxy');
    
    const tests = [
        {
            input: '127.0.0.1:1080',
            expected: { proxyMethod: 2, proxyType: 'socks5', host: '127.0.0.1', port: 1080 }
        },
        {
            input: 'socks5://user:pass@127.0.0.1:1080',
            expected: { proxyMethod: 2, proxyType: 'socks5', host: '127.0.0.1', port: 1080, proxyUserName: 'user', proxyPassword: 'pass' }
        },
        {
            input: 'http://127.0.0.1:8080',
            expected: { proxyMethod: 2, proxyType: 'http', host: '127.0.0.1', port: 8080 }
        },
        {
            input: '',
            expected: { proxyMethod: 2, proxyType: 'noproxy' }
        }
    ];
    
    for (const test of tests) {
        const result = bitbrowser.parseProxy(test.input);
        assert.strictEqual(result.proxyMethod, test.expected.proxyMethod, `proxyMethod mismatch for ${test.input}`);
        assert.strictEqual(result.proxyType, test.expected.proxyType, `proxyType mismatch for ${test.input}`);
        assert.strictEqual(result.host, test.expected.host, `host mismatch for ${test.input}`);
        assert.strictEqual(result.port, test.expected.port, `port mismatch for ${test.input}`);
        console.log(`  ✅ ${test.input || '(empty)'} → ${result.proxyType}`);
    }
}

/**
 * 测试: 提供商判断
 */
async function testProviders() {
    console.log('\n[测试] 提供商判断');
    
    console.log('  BitBrowser:', bitbrowser.isBitBrowserProvider());
    console.log('  本地浏览器:', bitbrowser.isLocalProvider());
    console.log('  Steel:', bitbrowser.isSteelProvider());
}

/**
 * 测试: API 连接
 */
async function testConnection() {
    console.log('\n[测试] BitBrowser 连接');
    
    try {
        const windows = await bitbrowser.listWindows();
        console.log('  ✅ 连接成功，当前窗口数:', windows.length);
    } catch (error) {
        console.log('  ❌ 连接失败:', error.message);
        console.log('  请确保 BitBrowser 已启动并运行在默认端口 (54345)');
    }
}

/**
 * 测试: 窗口管理
 */
async function testWindowManagement() {
    console.log('\n[测试] 窗口管理');
    
    try {
        // 列出窗口
        const windows = await bitbrowser.listWindows();
        console.log('  窗口列表:', windows.length);
        
        // 获取配置
        console.log('  API URL:', bitbrowser.CONFIG.apiUrl);
        console.log('  强制新建模式:', bitbrowser.ALWAYS_FRESH_MODE);
        
    } catch (error) {
        console.log('  ❌ 错误:', error.message);
    }
}

/**
 * 运行所有测试
 */
async function runTests() {
    console.log('='.repeat(50));
    console.log('BitBrowser Module 测试');
    console.log('='.repeat(50));
    
    await testParseProxy();
    await testProviders();
    await testConnection();
    await testWindowManagement();
    
    console.log('\n' + '='.repeat(50));
    console.log('测试完成');
    console.log('='.repeat(50));
}

runTests().catch(console.error);

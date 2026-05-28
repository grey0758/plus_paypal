/**
 * BitBrowser Module - 使用示例
 * 
 * 演示如何使用整合后的模块
 */

require('dotenv').config();

/**
 * 示例1: 直接使用 bitbrowser-module
 */
async function exampleBitbrowserModule() {
    console.log('='.repeat(60));
    console.log('[示例1] 直接使用 bitbrowser-module');
    console.log('='.repeat(60));
    
    const bitbrowser = require('./index');
    
    // 检查是否为 BitBrowser 提供商
    console.log('BitBrowser 提供商:', bitbrowser.isBitBrowserProvider());
    
    // 获取窗口列表
    const windows = await bitbrowser.listWindows();
    console.log('当前窗口数:', windows.length);
    
    // 打开浏览器
    console.log('\n打开浏览器...');
    const { browser, windowId } = await bitbrowser.openBrowser('', {
        startUrl: 'https://www.google.com'
    });
    
    console.log('窗口ID:', windowId);
    
    const page = await browser.newPage();
    await page.goto('https://www.google.com');
    console.log('页面标题:', await page.title());
    
    await browser.close();
    console.log('浏览器已关闭');
}

/**
 * 示例2: 使用 browser-channel（推荐）
 */
async function exampleBrowserChannel() {
    console.log('='.repeat(60));
    console.log('[示例2] 使用 BrowserChannel（推荐）');
    console.log('='.repeat(60));
    
    const { BrowserChannel } = require('./browser-channel');
    
    // 打开浏览器
    const channel = await BrowserChannel.open({
        startUrl: 'https://chatgpt.com',
        remark: '示例'
    });
    
    const page = await channel.getPage();
    await page.goto('https://chatgpt.com');
    console.log('页面标题:', await page.title());
    
    // 保存截图
    await channel.screenshot('example.png');
    
    await channel.close();
}

/**
 * 示例3: 使用 withChannel 自动清理
 */
async function exampleWithChannel() {
    console.log('='.repeat(60));
    console.log('[示例3] 使用 withChannel 自动清理');
    console.log('='.repeat(60));
    
    const { BrowserChannel } = require('./browser-channel');
    
    await BrowserChannel.withChannel({
        startUrl: 'https://chatgpt.com'
    }, async (channel) => {
        const page = await channel.getPage();
        await page.goto('https://chatgpt.com');
        console.log('页面标题:', await page.title());
        console.log('窗口ID:', channel.windowId);
        // 退出时自动关闭浏览器
    });
    
    console.log('浏览器已自动关闭');
}

/**
 * 示例4: 使用代理
 */
async function exampleWithProxy() {
    console.log('='.repeat(60));
    console.log('[示例4] 使用自定义代理');
    console.log('='.repeat(60));
    
    const { BrowserChannel } = require('./browser-channel');
    
    const channel = await BrowserChannel.open({
        proxyUrl: 'socks5://127.0.0.1:1080', // 替换为你的代理
        startUrl: 'https://chatgpt.com'
    });
    
    console.log('代理IP信息:', channel.proxyIpInfo);
    
    await channel.close();
}

/**
 * 示例5: 解析代理 URL
 */
async function exampleParseProxy() {
    console.log('='.repeat(60));
    console.log('[示例5] 解析代理 URL');
    console.log('='.repeat(60));
    
    const { parseProxy } = require('./index');
    
    const tests = [
        '127.0.0.1:1080',
        'socks5://127.0.0.1:1080',
        'http://user:pass@127.0.0.1:8080',
        'socks5://user:pass@127.0.0.1:1080'
    ];
    
    for (const url of tests) {
        const parsed = parseProxy(url);
        console.log(`\n原始: ${url}`);
        console.log('解析:', JSON.stringify(parsed, null, 2));
    }
}

/**
 * 示例6: 批量操作
 */
async function exampleBatchOperations() {
    console.log('='.repeat(60));
    console.log('[示例6] 批量刷新指纹');
    console.log('='.repeat(60));
    
    const bitbrowser = require('./index');
    
    // 获取窗口列表
    const windows = await bitbrowser.listWindows();
    const windowIds = windows
        .filter(w => !w.isDelete && Number(w.status) === 1)
        .map(w => w.id);
    
    if (windowIds.length > 0) {
        console.log('刷新', windowIds.length, '个窗口的指纹...');
        await bitbrowser.batchRefreshFingerprints(windowIds);
    } else {
        console.log('没有运行中的窗口');
    }
}

/**
 * 示例7: 指纹和缓存操作
 */
async function exampleFingerprintOperations() {
    console.log('='.repeat(60));
    console.log('[示例7] 指纹和缓存操作');
    console.log('='.repeat(60));
    
    const bitbrowser = require('./index');
    
    // 打开浏览器
    const { browser, windowId } = await bitbrowser.openBrowser();
    console.log('窗口ID:', windowId);
    
    // 刷新指纹
    await bitbrowser.refreshFingerprint(windowId);
    
    // 清理缓存
    await bitbrowser.clearCache(windowId);
    
    // 清理 Cookies
    await bitbrowser.clearCookies(windowId);
    
    // 一站式重置
    const page = await browser.newPage();
    await bitbrowser.resetBrowser(browser, page, windowId);
    
    await browser.close();
}

// 运行所有示例
async function main() {
    try {
        // 运行所有示例
        await exampleParseProxy();
        
        // 取消注释以运行其他示例
        // await exampleBitbrowserModule();
        // await exampleBrowserChannel();
        // await exampleWithChannel();
        // await exampleWithProxy();
        // await exampleBatchOperations();
        // await exampleFingerprintOperations();
        
    } catch (error) {
        console.error('错误:', error.message);
    }
    
    process.exit(0);
}

main();

/**
 * browser-channel.js - BitBrowser 浏览器通道
 *
 * 基于 browser-driver 的高级封装，提供简洁的浏览器使用接口
 * 代理注入由 BitBrowser 预配置的绑定规则自动处理（jp-ydy001 / us-ydy001）
 * us / jo 窗口不管理代理，由 BitBrowser 预绑定
 */

const bitbrowser = require('./index');
const errorTracker = require('../../core/error-tracker');
const path = require('path');

class BrowserChannel {
    constructor(windowId, browser, page, options = {}, currentProxy = null) {
        this.windowId = windowId;
        this.browser = browser;
        this.page = page;
        this.options = options;
        this.currentProxy = currentProxy;
    }

    static async open(options = {}) {
        const { startUrl } = options;

        // 代理完全由 BitBrowser 管理，不在本系统中注入
        errorTracker.logInfo('BrowserChannel', `打开浏览器（代理由 BitBrowser 预绑定，不自动注入）`);

        const { browser, windowId } = await bitbrowser.openBrowser('');
        const page = browser.contexts()[0]?.newPage
            ? await (browser.contexts()[0] || await browser.newContext()).newPage()
            : null;

        if (!page) {
            throw new errorTracker.BrowserError('无法创建页面');
        }

        const channel = new BrowserChannel(windowId, browser, page, options, null);

        try {
            await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });

            const cdpSession = await page.context().newCDPSession(page);
            await cdpSession.send('Page.addScriptToEvaluateOnDocumentCreation', {
                script: `Object.defineProperty(navigator, 'language', {get: () => 'en-US'}); Object.defineProperty(navigator, 'languages', {get: () => ['en-US', 'en']});`
            }).catch(() => {});
        } catch (e) {
            errorTracker.logWarn('BrowserChannel', `设置语言失败: ${e.message}`);
        }

        if (startUrl) {
            await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.addInitScript(() => {
                Object.defineProperty(navigator, 'language', {get: () => 'en-US'});
                Object.defineProperty(navigator, 'languages', {get: () => ['en-US', 'en']});
            }).catch(() => {});
        }

        return channel;
    }

    static async withChannel(options, callback) {
        const channel = await BrowserChannel.open(options);
        try {
            await callback(channel);
        } finally {
            await channel.close();
        }
    }

    getPage() {
        return this.page;
    }

    async screenshot(filename = 'screenshot.png') {
        const filepath = path.isAbsolute(filename) ? filename : errorTracker.SNAPSHOTS_ERROR_DIR + '/' + filename;
        await this.page.screenshot({ path: filepath });
        errorTracker.logInfo('Screenshot', filepath);
    }

    async close() {
        try {
            if (this.browser) {
                await this.browser.close().catch(() => {});
            }
        } catch (_) {}
        try {
            if (this.windowId) {
                await bitbrowser.closeAndDeleteWindow(this.windowId).catch(() => {});
            }
        } catch (_) {}
        errorTracker.logInfo('BrowserChannel', `已关闭: ${this.windowId}`);
    }
}

module.exports = { BrowserChannel };

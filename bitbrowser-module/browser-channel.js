/**
 * browser-channel.js - BitBrowser 浏览器通道
 */

const bitbrowser = require('./index');

class BrowserChannel {
    constructor(windowId, browser, page, options = {}) {
        this.windowId = windowId;
        this.browser = browser;
        this.page = page;
        this.options = options;
    }

    static async open(options = {}) {
        const { proxyUrl, region, startUrl, remark } = options;
        let proxy = proxyUrl;
        if (!proxy && region) {
            const b2proxy = require('../b2proxy');
            if (b2proxy.isEnabled()) {
                await b2proxy.bootstrap();
                proxy = await b2proxy.getProxyForRegion(region || 'US');
            }
        }

        console.log(`[BrowserChannel] 打开浏览器，代理: ${proxy || '无'}`);
        const { browser, windowId } = await bitbrowser.openBrowser(proxy);
        const page = browser.contexts()[0]?.newPage ? await (browser.contexts()[0] || await browser.newContext()).newPage() : null;
        
        if (!page) {
            throw new Error('无法创建页面');
        }

        const channel = new BrowserChannel(windowId, browser, page, options);
        
        if (startUrl) {
            await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
        await this.page.screenshot({ path: filename });
        console.log(`[Screenshot] ${filename}`);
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
        console.log(`[BrowserChannel] 已关闭: ${this.windowId}`);
    }
}

module.exports = { BrowserChannel };

/**
 * Browser Channel - 统一浏览器通道模块
 * 
 * 功能：
 * - 统一的浏览器打开/关闭接口
 * - 内置代理注入（B2Proxy）
 * - 错误处理和重试
 * - 截图和日志保存
 * - 多流程复用
 * 
 * 基于 bitbrowser-module 提供的高级浏览器管理功能
 * 
 * 使用方式：
 * 
 * // 1. 简单打开（无代理）
 * const channel = await BrowserChannel.open();
 * 
 * // 2. 自动代理（从 B2Proxy 获取）
 * const channel = await BrowserChannel.open({ proxy: true });
 * 
 * // 3. 自定义代理
 * const channel = await BrowserChannel.open({ proxyUrl: 'socks5://host:port' });
 * 
 * // 4. 指定作用域
 * const channel = await BrowserChannel.open({ scope: 'openai' });
 * 
 * // 使用完成后
 * await channel.close();
 * 
 * // 或者使用 with 模式（自动清理）
 * await BrowserChannel.withChannel(async (channel) => {
 *     const { page } = channel;
 *     await page.goto('https://chat.openai.com');
 * });
 */

const axios = require('axios');
const path = require('path');
const fs = require('fs');

// 导入 bitbrowser-module
const bitbrowser = require('./index');

const { chromium } = require('playwright');

// ==================== 配置 ====================

const CONFIG = {
    // B2Proxy 配置
    b2proxyApiUrl: process.env.B2PROXY_DIRECT_API_URL || 'http://global.rrp.bestgo.work:8089/gen',
    
    // 代理作用域
    proxyScopes: {
        openai: {
            envKey: 'OPENAI_PROXY',
            envPoolKey: 'OPENAI_PROXY_POOL'
        },
        paypal: {
            envKey: 'PAYPAL_PROXY',
            envPoolKey: 'PAYPAL_PROXY_POOL'
        },
        outlook: {
            envKey: 'OUTLOOK_PROXY',
            envPoolKey: 'OUTLOOK_PROXY_POOL'
        }
    },
    
    // 默认设置
    defaults: {
        headful: process.env.HEADFUL === '1',
        maxRetries: 3,
        retryDelay: 3000,
        pageTimeout: 60000
    },
    
    // 日志目录
    logDir: path.join(__dirname, '..', 'logs'),
    snapshotDir: path.join(__dirname, '..', 'snapshots')
};

// 初始化目录
[CONFIG.logDir, CONFIG.snapshotDir].forEach(dir => {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
});

// ==================== 工具函数 ====================

/**
 * 日志记录
 */
function log(level, message, ...args) {
    const timestamp = new Date().toISOString();
    const prefix = `[${timestamp}] [${level.toUpperCase()}]`;
    console.log(prefix, message, ...args);
}

const logger = {
    info: (msg, ...args) => log('info', msg, ...args),
    warn: (msg, ...args) => log('warn', msg, ...args),
    error: (msg, ...args) => log('error', msg, ...args),
    debug: (msg, ...args) => {
        if (process.env.DEBUG === 'true') {
            log('debug', msg, ...args);
        }
    }
};

/**
 * 随机延迟
 */
function randomDelay(min = 1000, max = 3000) {
    return new Promise(r => setTimeout(r, Math.random() * (max - min) + min));
}

/**
 * 获取环境变量中的代理
 */
function getProxyFromEnv(scope = 'openai') {
    const scopeConfig = CONFIG.proxyScopes[scope] || CONFIG.proxyScopes.openai;
    
    const poolStr = process.env[scopeConfig.envPoolKey] || process.env.OPENAI_PROXY_POOL || '';
    if (poolStr) {
        const pool = poolStr.split(/[\n,;]+/).filter(Boolean);
        if (pool.length > 0) {
            return pool[Math.floor(Math.random() * pool.length)];
        }
    }
    
    return process.env[scopeConfig.envKey] || process.env.PROXY || '';
}

/**
 * 从 B2Proxy API 获取代理
 */
async function getProxyFromB2Proxy(region = 'US') {
    const params = {
        zone: 'custom',
        ptype: '1',
        proto: 'http',
        region: region.toUpperCase(),
        count: '1',
        sessType: 'sticky'
    };
    
    logger.info(`[B2Proxy] 请求地区: ${region}, 类型: sticky session`);
    
    const response = await axios.get(CONFIG.b2proxyApiUrl, { params, timeout: 30000 });
    const text = String(response.data || '').trim();
    const proxyList = text.split(/[\r\n,]+/).filter(p => p.includes(':'));
    
    if (proxyList.length === 0) {
        throw new Error('B2Proxy API 返回空数据');
    }
    
    const proxy = proxyList[0].trim();
    logger.info(`[B2Proxy] 获取到代理: ${proxy} (地区: ${region})`);
    
    return proxy;
}

/**
 * 验证代理 IP 是否生效
 * 
 * @param {string} proxyUrl - 代理 URL
 * @param {string} expectedRegion - 预期地区
 * @param {number} maxRetries - 最大重试次数
 * @returns {Promise<object>} 验证结果
 */
async function verifyProxyIp(proxyUrl, expectedRegion = '', maxRetries = 2) {
    if (!proxyUrl) {
        return { valid: false, ip: '', duration: 0, error: '无代理 URL' };
    }
    
    let lastError = '';
    const isSocks5 = proxyUrl.toLowerCase().startsWith('socks');
    
    // SOCKS5 代理需要使用 agent，axios 默认不支持
    if (isSocks5) {
        logger.info('[代理验证] SOCKS5 代理，跳过远程验证（由 BitBrowser 直接测试）');
        return { valid: true, ip: 'socks5-proxy', duration: 0, error: null, skipped: true };
    }
    
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            const startTime = Date.now();
            
            const response = await axios.get('https://api.ipify.org?format=json', {
                proxy: parseProxyUrlForAxios(proxyUrl),
                timeout: 30000
            });
            
            const duration = Date.now() - startTime;
            const currentIp = response.data?.ip || '';
            
            const ipRegex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
            if (!ipRegex.test(currentIp)) {
                logger.warn(`[代理验证] 第 ${attempt} 次尝试: IP 格式无效 (${currentIp})`);
                lastError = 'IP 格式无效';
                continue;
            }
            
            logger.info(`[代理验证] 第 ${attempt} 次尝试: IP ${currentIp}, 响应时间 ${duration}ms`);
            
            if (expectedRegion) {
                const regionValid = checkIpRegion(currentIp, expectedRegion);
                if (!regionValid) {
                    logger.warn(`[代理验证] IP 地区可能不匹配，预期: ${expectedRegion}, IP: ${currentIp}`);
                }
            }
            
            return { valid: true, ip: currentIp, duration, error: null };
            
        } catch (error) {
            lastError = error.message;
            logger.warn(`[代理验证] 第 ${attempt} 次尝试失败: ${error.message}`);
            
            if (attempt < maxRetries) {
                await new Promise(r => setTimeout(r, 3000));
            }
        }
    }
    
    logger.error(`[代理验证] 所有 ${maxRetries} 次尝试都失败了: ${lastError}`);
    return { valid: false, ip: '', duration: 0, error: lastError };
}

/**
 * 解析代理 URL 为 axios 格式
 */
function parseProxyUrlForAxios(proxyUrl) {
    try {
        const url = new URL(proxyUrl);
        const protocol = url.protocol.replace(':', '').toLowerCase();
        
        return {
            protocol: protocol,
            host: url.hostname,
            port: parseInt(url.port || (protocol === 'socks5' ? '1080' : '8080'), 10),
            auth: url.username ? {
                username: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password || '')
            } : undefined
        };
    } catch (e) {
        return false; // 禁用代理
    }
}

/**
 * 检查 IP 是否匹配预期地区
 */
function checkIpRegion(ip, region) {
    if (!ip) return false;
    
    const regionPrefixes = {
        'US': ['3.', '4.', '6.', '7.', '8.', '9.', '12.', '13.', '15.', '16.', '17.', '18.', '20.', '23.', '24.', '32.', '34.', '35.', '40.', '44.', '45.', '47.', '48.', '50.', '52.', '54.', '63.', '64.', '65.', '66.', '67.', '68.', '69.', '70.', '71.', '72.', '73.', '74.', '75.', '76.', '96.', '97.', '98.', '99.', '104.', '107.', '108.', '142.', '143.', '144.', '157.', '158.', '159.', '160.', '161.', '162.', '163.', '164.', '165.', '166.', '167.', '168.', '169.', '170.', '172.', '173.', '174.', '184.', '185.', '187.', '188.', '189.', '190.', '191.', '192.', '193.', '198.', '199.', '204.', '205.', '206.', '207.', '208.', '209.', '216.', '217.'],
        'JP': ['1.', '27.', '36.', '43.', '49.', '58.', '59.', '60.', '61.', '103.', '106.', '110.', '111.', '112.', '113.', '114.', '115.', '118.', '119.', '120.', '121.', '122.', '123.', '124.', '125.', '126.', '133.', '136.', '137.', '138.', '139.', '150.', '153.', '157.', '158.', '159.', '160.', '161.', '162.', '163.', '164.', '175.', '180.', '182.', '183.', '202.', '203.', '210.', '211.', '218.', '219.', '220.', '221.', '222.', '223.'],
        'UK': ['2.', '5.', '25.', '31.', '37.', '46.', '51.', '52.', '53.', '54.', '62.', '77.', '78.', '79.', '80.', '81.', '82.', '83.', '84.', '86.', '90.', '91.', '92.', '93.', '94.', '95.', '109.', '185.', '212.', '213.', '217.']
    };
    
    const prefixes = regionPrefixes[region.toUpperCase()];
    if (!prefixes) {
        logger.warn(`[代理验证] 未知地区代码: ${region}`);
        return true;
    }
    
    for (const prefix of prefixes) {
        if (ip.startsWith(prefix)) {
            return true;
        }
    }
    
    return false;
}

/**
 * 构建代理传输配置
 */
async function buildProxyTransport(proxyUrl) {
    if (!proxyUrl) return {};
    
    try {
        const url = new URL(proxyUrl);
        const protocol = url.protocol.replace(':', '').toLowerCase();
        
        // 构建标准代理格式
        const proxyConfig = {
            host: url.hostname,
            port: parseInt(url.port || (protocol === 'https' || protocol === 'socks5' ? '1080' : '8080'), 10),
            protocol: protocol,
            proxy: false // 禁用 axios 默认代理
        };
        
        // 如果有认证信息
        if (url.username) {
            proxyConfig.auth = {
                username: decodeURIComponent(url.username),
                password: decodeURIComponent(url.password || '')
            };
        }
        
        return proxyConfig;
    } catch (e) {
        return {};
    }
}

/**
 * 解析代理 URL（使用 bitbrowser 的 parseProxy）
 */
function parseProxyUrl(proxyUrl) {
    return bitbrowser.parseProxy(proxyUrl);
}

// ==================== BrowserChannel 类 ====================

class BrowserChannel {
    /**
     * 打开浏览器
     */
    static async open(options = {}) {
        const {
            proxy = false,
            proxyUrl = '',
            region = 'US',
            scope = 'openai',
            startUrl = '',
            platform = 'https://chatgpt.com',
            remark = 'browser-channel',
            verifyProxy = true
        } = options;
        
        let proxyFields = null;
        let actualProxyUrl = '';
        let proxyIpInfo = null;
        let proxyValid = true;
        
        if (proxy || proxyUrl) {
            if (proxyUrl) {
                actualProxyUrl = proxyUrl;
            } else {
                actualProxyUrl = getProxyFromEnv(scope);
                
                if (!actualProxyUrl && process.env.PROXY_PROVIDER === 'b2proxy') {
                    try {
                        const b2proxyIp = await getProxyFromB2Proxy(region);
                        actualProxyUrl = `socks5://${b2proxyIp}`;
                        logger.info(`[B2Proxy] 从 B2Proxy 获取 ${region} 代理:`, b2proxyIp);
                    } catch (e) {
                        logger.warn('B2Proxy 获取失败:', e.message);
                    }
                }
            }
            
            if (actualProxyUrl) {
                proxyFields = parseProxyUrl(actualProxyUrl);
                logger.info('使用代理:', actualProxyUrl);
                
                if (verifyProxy) {
                    logger.info(`[代理验证] 开始验证 ${region} 地区代理...`);
                    proxyIpInfo = await verifyProxyIp(actualProxyUrl, region);
                    
                    if (!proxyIpInfo.valid) {
                        logger.warn(`[代理验证] 警告: 代理验证失败 - ${proxyIpInfo.error}`);
                        proxyValid = false;
                    } else {
                        logger.info(`[代理验证] IP 验证通过: ${proxyIpInfo.ip}`);
                        logger.info(`[代理验证] 响应时间: ${proxyIpInfo.duration}ms`);
                    }
                }
            }
        }
        
        // 如果代理验证失败且设置了 verifyProxy 为 strict，则抛出错误
        if (!proxyValid && options.strictProxy === true) {
            throw new Error(`代理验证失败: ${proxyIpInfo?.error || '未知错误'}`);
        }
        
        // 使用 bitbrowser-module 打开浏览器
        const { browser } = await bitbrowser.openBrowser(actualProxyUrl, {
            startUrl,
            platform,
            remark
        });
        
        logger.info('浏览器窗口已打开:', browser.windowId);
        
        // 包装关闭函数
        const rawClose = browser.close.bind(browser);
        let closed = false;
        let errorOccurred = false;
        
        browser.markError = () => {
            errorOccurred = true;
            logger.warn('标记错误，窗口将保持以便调试');
        };
        
        browser.close = async () => {
            if (closed) return;
            closed = true;
            
            try {
                await rawClose();
            } catch (e) {
                logger.warn('CDP 关闭失败:', e.message);
            }
        };
        
        const channel = new BrowserChannel();
        channel.browser = browser;
        channel.windowId = browser.windowId;
        channel.proxyUrl = actualProxyUrl;
        channel.proxyIpInfo = proxyIpInfo;
        channel.region = region;
        channel.startTime = Date.now();
        
        return channel;
    }
    
    /**
     * 使用通道（自动清理）
     */
    static async withChannel(options, callback) {
        let channel = null;
        
        try {
            channel = await BrowserChannel.open(options);
            
            if (!channel.page) {
                const ctx = channel.browser.contexts()[0];
                channel.page = ctx ? await ctx.newPage() : await channel.browser.newPage();
            }
            
            return await callback(channel);
        } finally {
            if (channel) {
                await channel.close();
            }
        }
    }
    
    /**
     * 获取页面
     */
    async getPage(options = {}) {
        if (this.page) {
            return this.page;
        }
        
        const ctx = this.browser.contexts()[0];
        this.page = ctx ? await ctx.newPage() : await this.browser.newPage();
        
        if (options.viewport) {
            await this.page.setViewportSize(options.viewport);
        }
        
        return this.page;
    }
    
    /**
     * 保存截图
     */
    async screenshot(filename = '', options = {}) {
        const page = await this.getPage();
        
        if (!filename) {
            filename = `screenshot-${Date.now()}.png`;
        }
        
        const filepath = path.join(CONFIG.snapshotDir, filename);
        
        try {
            await page.screenshot({
                path: filepath,
                fullPage: options.fullPage !== false,
                ...options
            });
            logger.info('截图已保存:', filepath);
            return filepath;
        } catch (e) {
            logger.error('截图失败:', e.message);
            return null;
        }
    }
    
    /**
     * 保存页面内容
     */
    async saveContent(filename = '', selector = 'body') {
        const page = await this.getPage();
        
        if (!filename) {
            filename = `content-${Date.now()}.html`;
        }
        
        const filepath = path.join(CONFIG.snapshotDir, filename);
        
        try {
            const content = await page.content();
            fs.writeFileSync(filepath, content, 'utf-8');
            logger.info('页面内容已保存:', filepath);
            return filepath;
        } catch (e) {
            logger.error('保存页面内容失败:', e.message);
            return null;
        }
    }
    
    /**
     * 关闭通道
     */
    async close() {
        if (this.closed) return;
        this.closed = true;
        
        const duration = Date.now() - this.startTime;
        logger.info(`浏览器通道已关闭，运行时长: ${Math.round(duration / 1000)}s`);
        
        try {
            await this.browser.close();
        } catch (e) {
            logger.warn('关闭浏览器失败:', e.message);
        }
    }
    
    /**
     * 创建新的页面
     */
    async newPage(options = {}) {
        const ctx = this.browser.contexts()[0] || await this.browser.newContext();
        const page = await ctx.newPage();
        
        if (options.viewport) {
            await page.setViewportSize(options.viewport);
        }
        
        return page;
    }
}

// ==================== 导出 ====================

module.exports = {
    BrowserChannel,
    CONFIG,
    
    // 代理工具
    parseProxyUrl,
    getProxyFromEnv,
    getProxyFromB2Proxy,
    verifyProxyIp,
    checkIpRegion,
    
    // 快捷方法
    openBrowser: BrowserChannel.open.bind(BrowserChannel),
    withChannel: BrowserChannel.withChannel.bind(BrowserChannel),
    
    // 重新导出 bitbrowser-module
    bitbrowser
};

/**
 * 代理管理模块
 * 支持静态代理池和动态代理获取
 */

const axios = require('axios');
const db = require('./db');

// 代理配置
const CONFIG = {
    provider: process.env.PROXY_PROVIDER || '',
    b2proxyApiUrl: process.env.B2PROXY_API_URL || '',
    b2proxyApiKey: process.env.B2PROXY_API_KEY || '',
    openaiProxyPool: (process.env.OPENAI_PROXY_POOL || '').split(/[\n,;]+/).filter(Boolean),
    paypalProxyPool: (process.env.PAYPAL_PROXY_POOL || '').split(/[\n,;]+/).filter(Boolean)
};

// 缓存的代理
const proxyCache = new Map();
let cacheExpiry = 0;
const CACHE_TTL = 10 * 60 * 1000; // 10 分钟

/**
 * 从环境变量获取静态代理池
 */
function getFromStaticPool(scope = 'openai') {
    const pool = scope === 'paypal' ? CONFIG.paypalProxyPool : CONFIG.openaiProxyPool;
    if (pool.length === 0) return '';
    return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * 验证代理可用性
 */
async function validateProxy(proxyUrl) {
    if (!proxyUrl) return { valid: true, reason: '无代理' };
    
    try {
        const proxyUrlObj = new URL(proxyUrl);
        const testUrl = 'https://httpbin.org/ip';
        
        const proxyConfig = {
            proxy: {
                host: proxyUrlObj.hostname,
                port: parseInt(proxyUrlObj.port || (proxyUrlObj.protocol === 'https:' ? '443' : '80'), 10),
                protocol: proxyUrlObj.protocol.replace(':', '')
            }
        };
        
        if (proxyUrlObj.username) {
            proxyConfig.proxy.auth = {
                username: decodeURIComponent(proxyUrlObj.username),
                password: decodeURIComponent(proxyUrlObj.password)
            };
        }
        
        const response = await axios.get(testUrl, {
            ...proxyConfig,
            timeout: 10000,
            validateStatus: () => true
        });
        
        if (response.status === 200) {
            return { valid: true, ip: response.data?.origin || 'unknown' };
        } else {
            return { valid: false, reason: `HTTP ${response.status}` };
        }
    } catch (error) {
        return { valid: false, reason: error.message };
    }
}

/**
 * 获取代理（支持 B2Proxy 和静态池）
 */
async function getProxy(scope = 'openai', options = {}) {
    const { forceRefresh = false } = options;
    
    // 检查缓存
    const cacheKey = `proxy_${scope}`;
    if (!forceRefresh && Date.now() < cacheExpiry && proxyCache.has(cacheKey)) {
        console.log(`[Proxy] 使用缓存代理`);
        return proxyCache.get(cacheKey);
    }
    
    // 如果启用 B2Proxy
    if (CONFIG.provider === 'b2proxy' && CONFIG.b2proxyApiUrl) {
        try {
            const proxy = await getB2ProxyProxy(scope);
            if (proxy) {
                proxyCache.set(cacheKey, proxy);
                cacheExpiry = Date.now() + CACHE_TTL;
                console.log(`[Proxy] 获取到 B2Proxy 代理: ${maskProxy(proxy)}`);
                return proxy;
            }
        } catch (error) {
            console.warn(`[Proxy] B2Proxy 获取失败: ${error.message}`);
        }
    }
    
    // 回退到静态池
    const staticProxy = getFromStaticPool(scope);
    if (staticProxy) {
        proxyCache.set(cacheKey, staticProxy);
        cacheExpiry = Date.now() + CACHE_TTL;
        console.log(`[Proxy] 使用静态代理: ${maskProxy(staticProxy)}`);
        return staticProxy;
    }
    
    console.log(`[Proxy] 无可用代理`);
    return '';
}

/**
 * 从 B2Proxy API 获取代理
 */
async function getB2ProxyProxy(scope) {
    const region = scope === 'paypal' ? 'US' : 'US'; // 可以根据 scope 调整
    
    try {
        // B2Proxy API 调用格式
        const apiUrl = CONFIG.b2proxyApiUrl;
        const apiKey = CONFIG.b2proxyApiKey;
        
        // 示例 API 调用（根据实际 B2Proxy API 调整）
        const response = await axios.get(`${apiUrl}/gen`, {
            params: {
                apiKey,
                region,
                sessionType: 'sticky',
                count: 1
            },
            timeout: 30000
        });
        
        if (response.data && response.data.data) {
            const proxyData = response.data.data[0];
            if (proxyData) {
                return `http://${proxyData.ip}:${proxyData.port}`;
            }
        }
        
        return null;
    } catch (error) {
        throw error;
    }
}

/**
 * 获取用于 Playwright 的代理配置
 */
function buildPlaywrightProxy(proxyUrl) {
    if (!proxyUrl) return null;
    
    try {
        const url = new URL(proxyUrl);
        const keepRawUrl = (url.pathname && url.pathname !== '/') || url.search || url.hash;
        const server = keepRawUrl ? proxyUrl : `${url.protocol}//${url.host}`;
        
        const proxy = { server };
        if (url.username) proxy.username = decodeURIComponent(url.username);
        if (url.password) proxy.password = decodeURIComponent(url.password);
        
        return proxy;
    } catch (error) {
        return { server: proxyUrl };
    }
}

/**
 * 构建 Axios 代理配置
 */
function buildAxiosProxyConfig(proxyUrl) {
    if (!proxyUrl) return {};
    
    try {
        const url = new URL(proxyUrl);
        const protocol = url.protocol.replace(':', '');
        
        const proxy = {
            protocol,
            host: url.hostname,
            port: parseInt(url.port || (protocol === 'https' ? '443' : '80'), 10)
        };
        
        if (url.username || url.password) {
            proxy.auth = {
                username: decodeURIComponent(url.username || ''),
                password: decodeURIComponent(url.password || '')
            };
        }
        
        return { proxy };
    } catch (error) {
        return {};
    }
}

/**
 * 解析代理 URL
 */
function parseProxyUrl(proxyUrl) {
    if (!proxyUrl) return null;
    
    try {
        const url = new URL(proxyUrl);
        return {
            protocol: url.protocol.replace(':', ''),
            host: url.hostname,
            port: parseInt(url.port || (url.protocol === 'https:' ? '443' : '80'), 10),
            username: url.username ? decodeURIComponent(url.username) : '',
            password: url.password ? decodeURIComponent(url.password) : '',
            fullUrl: proxyUrl
        };
    } catch (error) {
        return null;
    }
}

/**
 * 隐藏代理敏感信息
 */
function maskProxy(proxyUrl) {
    if (!proxyUrl) return '无代理';
    
    try {
        const url = new URL(proxyUrl);
        const masked = `http://${url.hostname}:${url.port}`;
        if (url.username) {
            return `${masked} (认证: ${url.username.substring(0, 3)}***)`;
        }
        return masked;
    } catch (error) {
        return proxyUrl.substring(0, 30);
    }
}

/**
 * 释放代理（归还到池）
 */
async function releaseProxy(proxyUrl, scope = 'openai') {
    if (!proxyUrl) return;
    
    // B2Proxy 可能需要释放 API
    if (CONFIG.provider === 'b2proxy') {
        // B2Proxy 释放逻辑
        console.log(`[Proxy] 代理已使用完毕`);
    }
}

/**
 * 获取数据库中的代理
 */
async function getProxyFromDb(country = 'US') {
    try {
        const proxy = await db.getAvailableProxy(country);
        if (proxy) {
            return proxy.proxy_url;
        }
    } catch (error) {
        console.warn(`[Proxy] 从数据库获取代理失败: ${error.message}`);
    }
    return null;
}

/**
 * 轮换代理
 */
async function rotateProxy(scope = 'openai') {
    // 强制刷新获取新代理
    return await getProxy(scope, { forceRefresh: true });
}

module.exports = {
    CONFIG,
    getProxy,
    validateProxy,
    buildPlaywrightProxy,
    buildAxiosProxyConfig,
    parseProxyUrl,
    maskProxy,
    releaseProxy,
    getProxyFromDb,
    rotateProxy,
    getFromStaticPool
};

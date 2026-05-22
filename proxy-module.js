/**
 * 代理配置模块
 * 
 * 功能:
 * - 支持多种代理格式解析
 * - 作用域代理选择（OpenAI/PayPal/Outlook）
 * - 代理池轮换
 */

const crypto = require('crypto');

// 缓存异步获取的代理，避免重复调用
const proxyCache = new Map();

/**
 * 判断是否启用
 */
function isEnabled(value) {
    return /^(1|true|yes|on)$/i.test(String(value || '').trim());
}

/**
 * 解析代理池（支持多行、逗号、分号分隔）
 */
function parseProxyPool(value) {
    return String(value || '')
        .split(/[\n,;]+/)
        .map((item) => item.trim())
        .filter(Boolean);
}

/**
 * 从代理池随机选择一个
 */
function pickFromPool(value) {
    const pool = parseProxyPool(value);
    if (!pool.length) return '';
    return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * 获取第一个非空值
 */
function firstNonEmpty(...values) {
    for (const value of values) {
        const normalized = String(value || '').trim();
        if (normalized) return normalized;
    }
    return '';
}

/**
 * 解析代理 URL
 * 
 * @param {string} proxyUrl - 代理 URL，格式: http://user:pass@host:port
 * @returns {object|null} 解析后的代理配置
 */
function parseProxyUrl(proxyUrl) {
    if (!proxyUrl) {
        return null;
    }

    try {
        const parsed = new URL(proxyUrl);
        const hostWithPort = parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
        return {
            protocol: parsed.protocol.replace(':', ''),
            server: `${parsed.protocol}//${hostWithPort}`,
            host: parsed.hostname,
            port: parsed.port ? parseInt(parsed.port, 10) : undefined,
            username: decodeURIComponent(parsed.username || ''),
            password: decodeURIComponent(parsed.password || '')
        };
    } catch (error) {
        console.warn(`[代理] 代理格式无效: ${error.message}`);
        return null;
    }
}

/**
 * 构建 Playwright 代理配置
 * 
 * @param {string} proxyUrl - 代理 URL
 * @returns {object|null} Playwright 代理配置
 */
function buildPlaywrightProxy(proxyUrl) {
    const parsed = parseProxyUrl(proxyUrl);
    if (!parsed) {
        return null;
    }

    const proxy = {
        server: parsed.server
    };

    if (parsed.username) {
        proxy.username = parsed.username;
    }

    if (parsed.password) {
        proxy.password = parsed.password;
    }

    return proxy;
}

/**
 * 构建 Axios 代理配置
 * 
 * @param {string} proxyUrl - 代理 URL
 * @returns {object} Axios 代理配置
 */
function buildAxiosProxyConfig(proxyUrl) {
    const parsed = parseProxyUrl(proxyUrl);
    if (!parsed || !parsed.host || !parsed.port) {
        return {};
    }

    const proxy = {
        protocol: parsed.protocol,
        host: parsed.host,
        port: parsed.port
    };

    if (parsed.username || parsed.password) {
        proxy.auth = {
            username: parsed.username,
            password: parsed.password
        };
    }

    return { proxy };
}

/**
 * 构建 Axios 传输配置（支持 SOCKS5 和 HTTP 代理）
 * 
 * @param {string} proxyUrl - 代理 URL
 * @returns {Promise<object>} Axios 传输配置
 */
async function buildAxiosTransportConfig(proxyUrl) {
    if (!proxyUrl) {
        return {};
    }

    const parsed = parseProxyUrl(proxyUrl);
    if (!parsed) {
        return {};
    }

    if (parsed.protocol.startsWith('socks')) {
        const { SocksProxyAgent } = await import('socks-proxy-agent');
        const agent = new SocksProxyAgent(proxyUrl);
        return {
            httpAgent: agent,
            httpsAgent: agent,
            proxy: false
        };
    }

    const { HttpsProxyAgent } = await import('https-proxy-agent');
    const agent = new HttpsProxyAgent(proxyUrl);
    return {
        httpAgent: agent,
        httpsAgent: agent,
        proxy: false
    };
}

/**
 * 根据作用域获取代理
 * 
 * @param {string} scope - 作用域: openai/gpt/paypal/payment/outlook/email
 * @param {string} fallback - 回退代理
 * @param {string} hintKey - 提示键
 * @returns {string} 代理 URL
 */
function getScopedProxy(scope, fallback = '', hintKey = '') {
    const normalizedScope = String(scope || '').trim().toLowerCase();
    const hint = String(hintKey || process.env.PROXY_HINT || '').trim();

    // OpenAI / GPT 作用域
    if (normalizedScope === 'openai' || normalizedScope === 'gpt') {
        return firstNonEmpty(
            pickFromPool(process.env.OPENAI_PROXY_POOL),
            pickFromPool(process.env.GPT_PROXY_POOL),
            process.env.OPENAI_PROXY,
            process.env.GPT_PROXY,
            fallback,
            process.env.PROXY
        );
    }

    // PayPal / Payment 作用域
    if (normalizedScope === 'paypal' || normalizedScope === 'payment') {
        return firstNonEmpty(
            pickFromPool(process.env.PAYPAL_PROXY_POOL),
            pickFromPool(process.env.PAYMENT_PROXY_POOL),
            process.env.PAYPAL_PROXY,
            process.env.PAYMENT_PROXY,
            fallback,
            process.env.PROXY
        );
    }

    // Outlook / Email 作用域
    if (normalizedScope === 'outlook' || normalizedScope === 'email') {
        return firstNonEmpty(
            pickFromPool(process.env.OUTLOOK_PROXY_POOL),
            process.env.OUTLOOK_PROXY,
            fallback,
        );
    }

    return firstNonEmpty(fallback, process.env.PROXY);
}

/**
 * 检查代理可用性
 * 
 * @param {string} proxyUrl - 代理 URL
 * @returns {Promise<boolean>} 代理是否可用
 */
async function checkProxyAvailability(proxyUrl) {
    if (!proxyUrl) return true;

    const transportConfig = await buildAxiosTransportConfig(proxyUrl);

    const probeUrls = [
        'https://httpbin.org/ip',
        'https://api.ipify.org?format=json'
    ];

    const perUrlAttempts = 2;
    const pauseBetweenAttemptsMs = 2000;
    const pauseBetweenUrlsMs = 1500;

    for (const url of probeUrls) {
        for (let attempt = 1; attempt <= perUrlAttempts; attempt += 1) {
            try {
                const response = await fetch(url, {
                    ...transportConfig,
                    signal: AbortSignal.timeout(18000)
                });

                if (response.ok) {
                    return true;
                }
            } catch (error) {
                // 探针失败，继续下一次
            }

            if (attempt < perUrlAttempts) {
                await new Promise(r => setTimeout(r, pauseBetweenAttemptsMs));
            }
        }
        await new Promise(r => setTimeout(r, pauseBetweenUrlsMs));
    }

    console.error(`[代理检查] 全部探针失败`);
    return false;
}

/**
 * 从环境变量获取所有代理池
 */
function getAllProxyPools() {
    return {
        openai: parseProxyPool(process.env.OPENAI_PROXY_POOL || ''),
        paypal: parseProxyPool(process.env.PAYPAL_PROXY_POOL || ''),
        outlook: parseProxyPool(process.env.OUTLOOK_PROXY_POOL || ''),
        general: parseProxyPool(process.env.PROXY || '')
    };
}

module.exports = {
    // 解析和构建
    parseProxyUrl,
    buildPlaywrightProxy,
    buildAxiosProxyConfig,
    buildAxiosTransportConfig,
    
    // 代理选择
    getScopedProxy,
    pickFromPool,
    parseProxyPool,
    firstNonEmpty,
    isEnabled,
    
    // 代理检查
    checkProxyAvailability,
    getAllProxyPools
};

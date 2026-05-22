/**
 * ChatGPT Plus PayPal 支付链接生成模块
 * 
 * 基于 /backend-api/payments/checkout 接口生成 Stripe hosted 支付链接
 */

const axios = require('axios');

/**
 * 从 client_secret 提取 URL fragment
 */
function extractFragmentFromClientSecret(clientSecret, sessionId) {
    if (!clientSecret || !sessionId) return '';
    const marker = `${sessionId}_secret_`;
    const idx = clientSecret.indexOf(marker);
    if (idx < 0) return '';
    const fragEncoded = clientSecret.slice(idx + marker.length);
    return fragEncoded ? `#${fragEncoded}` : '';
}

/**
 * ChatGPT 支付服务
 */
class ChatGPTPaymentService {
    constructor(accessToken, options = {}) {
        this.accessToken = accessToken;
        this.userAgent = options.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36';
    }

    /**
     * 创建 Checkout Session 并返回支付链接
     */
    async createCheckoutSession(config = {}) {
        const country = String(config.country || 'US').trim().toUpperCase();
        const currency = this.getCurrencyForCountry(country);

        console.log('[Payment] 创建 Checkout Session...');
        console.log('[Payment] 国家:', country);
        console.log('[Payment] 货币:', currency);

        try {
            const response = await axios.post(
                'https://chatgpt.com/backend-api/payments/checkout',
                {
                    entry_point: 'all_plans_pricing_modal',
                    plan_name: 'chatgptplusplan',
                    billing_details: {
                        country,
                        currency
                    },
                    promo_campaign: {
                        promo_campaign_id: config.promoCampaignId || 'plus-1-month-free',
                        is_coupon_from_query_param: false
                    },
                    check_card_proxy: true
                },
                {
                    headers: {
                        'Authorization': `Bearer ${this.accessToken}`,
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'Origin': 'https://chatgpt.com',
                        'Referer': 'https://chatgpt.com/?promo_campaign=plus-1-month-free',
                        'User-Agent': this.userAgent
                    },
                    timeout: 30000
                }
            );

            if (response.status !== 200) {
                console.error('[Payment] HTTP 错误:', response.status);
                return null;
            }

            const data = response.data;
            console.log('[Payment] 响应状态:', data.status);
            console.log('[Payment] Checkout UI Mode:', data.checkout_ui_mode);
            console.log('[Payment] Processor Entity:', data.processor_entity);

            // 提取 session ID
            const sessionId = data.checkout_session_id;
            if (!sessionId) {
                console.error('[Payment] 未获取到 checkout_session_id');
                return null;
            }

            // 优先级1: 直接使用 data.url (hosted 模式)
            if (data.url && data.url.includes('#')) {
                console.log('[Payment] ✅ 使用 data.url (hosted 模式)');
                return {
                    success: true,
                    sessionId,
                    url: data.url,
                    uiMode: data.checkout_ui_mode,
                    processorEntity: data.processor_entity,
                    clientSecret: data.client_secret
                };
            }

            // 优先级2: 从 client_secret 提取 fragment
            const fragment = extractFragmentFromClientSecret(data.client_secret, sessionId);
            if (fragment) {
                const checkoutUrl = `https://pay.openai.com/c/pay/${sessionId}${fragment}`;
                console.log('[Payment] ✅ 从 client_secret 构造 URL');
                return {
                    success: true,
                    sessionId,
                    url: checkoutUrl,
                    uiMode: data.checkout_ui_mode,
                    processorEntity: data.processor_entity,
                    clientSecret: data.client_secret
                };
            }

            // 优先级3: custom 模式
            const checkoutUrl = data.url ||
                (data.processor_entity ? `https://chatgpt.com/checkout/${data.processor_entity}/${sessionId}` : '');
            console.log('[Payment] ⚠️ 使用 custom 模式短链接');
            return {
                success: true,
                sessionId,
                url: checkoutUrl,
                uiMode: data.checkout_ui_mode,
                processorEntity: data.processor_entity,
                clientSecret: data.client_secret,
                isShortLink: true
            };

        } catch (error) {
            console.error('[Payment] 请求失败:', error.message);
            if (error.response) {
                console.error('[Payment] HTTP 状态:', error.response.status);
                console.error('[Payment] 响应数据:', JSON.stringify(error.response.data, null, 2));
            }
            return {
                success: false,
                error: error.message,
                status: error.response?.status,
                data: error.response?.data
            };
        }
    }

    /**
     * 根据国家获取货币代码
     */
    getCurrencyForCountry(country) {
        const currencyMap = {
            'US': 'USD',
            'GB': 'GBP',
            'DE': 'EUR',
            'FR': 'EUR',
            'IT': 'EUR',
            'ES': 'EUR',
            'NL': 'EUR',
            'IE': 'EUR',
            'JP': 'JPY',
            'CA': 'CAD',
            'AU': 'AUD',
            'IN': 'INR',
            'BR': 'BRL',
            'MX': 'MXN'
        };
        return currencyMap[country] || 'USD';
    }
}

/**
 * 使用浏览器上下文创建 Checkout Session（避免 403）
 */
async function createCheckoutWithBrowser(page, config = {}) {
    console.log('[Payment] 使用浏览器上下文创建 Checkout Session...');

    const country = String(config.country || 'US').trim().toUpperCase();
    const currency = config.currency || 'USD';

    try {
        // 注入 JS 代码来拦截请求
        let checkoutData = null;

        await page.exposeFunction('onCheckoutResponse', (data) => {
            checkoutData = data;
        });

        await page.evaluate(() => {
            // 拦截 /backend-api/payments/checkout 响应
            const originalFetch = window.fetch;
            window.fetch = async (...args) => {
                const response = await originalFetch(...args);
                
                if (args[0]?.includes?.('/backend-api/payments/checkout')) {
                    try {
                        const data = await response.clone().json();
                        window.onCheckoutResponse(data);
                    } catch (e) {
                        console.error('Failed to parse checkout response:', e);
                    }
                }
                
                return response;
            };
        });

        // 触发 checkout 请求
        console.log('[Payment] 触发 checkout 请求...');
        
        await page.evaluate(async (cfg) => {
            const response = await fetch('https://chatgpt.com/backend-api/payments/checkout', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json',
                    'Origin': 'https://chatgpt.com',
                    'Referer': 'https://chatgpt.com/'
                },
                body: JSON.stringify({
                    entry_point: 'all_plans_pricing_modal',
                    plan_name: 'chatgptplusplan',
                    billing_details: {
                        country: cfg.country,
                        currency: cfg.currency
                    },
                    promo_campaign: {
                        promo_campaign_id: 'plus-1-month-free',
                        is_coupon_from_query_param: false
                    },
                    check_card_proxy: true
                })
            });
            
            return await response.json();
        }, { country, currency });

        // 等待响应
        await page.waitForFunction(() => window.checkoutResponseData, { timeout: 30000 });

        const data = await page.evaluate(() => window.checkoutResponseData);
        
        // 解析响应
        const sessionId = data.checkout_session_id;
        
        if (data.url && data.url.includes('#')) {
            return {
                success: true,
                sessionId,
                url: data.url,
                uiMode: data.checkout_ui_mode,
                processorEntity: data.processor_entity
            };
        }

        // 提取 fragment
        const fragment = extractFragmentFromClientSecret(data.client_secret, sessionId);
        if (fragment) {
            return {
                success: true,
                sessionId,
                url: `https://pay.openai.com/c/pay/${sessionId}${fragment}`,
                uiMode: data.checkout_ui_mode,
                processorEntity: data.processor_entity
            };
        }

        return {
            success: true,
            sessionId,
            url: data.url || `https://chatgpt.com/checkout/${data.processor_entity}/${sessionId}`,
            uiMode: data.checkout_ui_mode,
            processorEntity: data.processor_entity,
            isShortLink: true
        };

    } catch (error) {
        console.error('[Payment] 浏览器上下文请求失败:', error.message);
        return {
            success: false,
            error: error.message
        };
    }
}

module.exports = {
    ChatGPTPaymentService,
    createCheckoutWithBrowser,
    extractFragmentFromClientSecret
};

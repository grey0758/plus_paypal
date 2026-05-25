/**
 * GPT PayPal Module - ChatGPT Plus PayPal 长链接获取模块
 * 
 * 整合登录、Session获取、Checkout Session创建、PayPal长链接生成
 * 
 * @author Auto Generated
 * @version 1.0.0
 */

const path = require('path');
const fs = require('fs');
const axios = require('axios');

// 子模块
const { BrowserChannel } = require('../bitbrowser-module/browser-channel');
const wyx66Module = require('../wyx66-module');
const db = require('../db');

// ============= 常量配置 =============

const OTP_INPUT_SELECTORS = [
    'input[autocomplete="one-time-code"]',
    'input[inputmode="numeric"]',
    'input[name="code"]',
    'input[type="tel"]',
    'input[type="text"]'
];

const EMAIL_INPUT_SELECTORS = [
    'input[type="email"]',
    'input[name="email"]',
    'input[placeholder*="email" i]'
];

const MAX_OTP_RETRIES = 5;

// ============= 导出配置 =============

const exportDir = path.join(__dirname, '..', 'exports');

// ============= 辅助函数 =============

/**
 * 人类化输入
 */
async function humanType(page, selector, text) {
    await page.focus(selector);
    for (const char of text) {
        await page.type(selector, char, { delay: Math.random() * 100 + 50 });
    }
}

/**
 * 人类化点击
 */
async function humanClick(page, selector) {
    const element = await page.waitForSelector(selector, { visible: true });
    await element.hover();
    await new Promise(r => setTimeout(r, Math.random() * 500 + 200));
    await element.click();
}

/**
 * 清除并输入
 */
async function clearAndType(page, selector, text) {
    const input = page.locator(selector).first();
    await input.waitFor({ state: 'visible', timeout: 30000 });
    await input.click({ clickCount: 3 });
    await input.fill('');
    await new Promise(r => setTimeout(r, Math.random() * 400 + 150));
    await humanType(page, selector, text);
}

/**
 * 检测验证码错误
 */
async function isOtpIncorrect(page) {
    const errorPatterns = ['代码不正确', 'code incorrect', 'the code is incorrect', 'invalid code', 'incorrect code'];
    try {
        const bodyText = String(await page.textContent('body', { timeout: 4000 }).catch(() => '') || '').toLowerCase();
        return errorPatterns.some(pattern => bodyText.includes(pattern.toLowerCase()));
    } catch (_) { return false; }
}

/**
 * 检测是否已登录成功
 */
async function isLoggedIn(page) {
    try {
        const url = page.url();
        if (url.includes('chatgpt.com') && !url.includes('/auth/') && !url.includes('/login') && !url.includes('/email-verification')) {
            return true;
        }
        if (url.includes('/c/') || url.includes('/chat/')) return true;
        return false;
    } catch (_) { return false; }
}

/**
 * 检测是否在邮箱验证页面
 */
async function isEmailVerificationPage(page) {
    try {
        return page.url().includes('/email-verification');
    } catch (_) { return false; }
}

/**
 * 等待邮箱输入框
 */
async function waitForEmailInput(page, timeout = 60000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (await isLoggedIn(page)) return 'LOGGED_IN';
        
        for (const selector of EMAIL_INPUT_SELECTORS) {
            try {
                if (await page.locator(selector).first().isVisible({ timeout: 1000 }).catch(() => false)) {
                    return selector;
                }
            } catch (_) {}
        }
        await page.waitForTimeout(1000);
    }
    return null;
}

/**
 * 等待 OTP 输入框
 */
async function findVisibleOtpSelector(page, timeout = 60000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (await isLoggedIn(page)) return 'LOGGED_IN';
        
        for (const selector of OTP_INPUT_SELECTORS) {
            try {
                if (await page.locator(selector).first().isVisible().catch(() => false)) {
                    return selector;
                }
            } catch (_) {}
        }
        
        try {
            if (await page.locator('input[type="password"]').first().isVisible({ timeout: 1000 }).catch(() => false)) {
                return 'PASSWORD_INPUT';
            }
        } catch (_) {}
        
        await page.waitForTimeout(500);
    }
    return null;
}

/**
 * 处理密码输入
 */
async function handlePasswordInput(page, password) {
    console.log('[Login] 输入密码...');
    const passwordInput = page.locator('input[type="password"]').first();
    await passwordInput.waitFor({ state: 'visible', timeout: 30000 });
    await clearAndType(page, 'input[type="password"]', password);
    await new Promise(r => setTimeout(r, Math.random() * 500 + 300));
    await humanClick(page, 'button[type="submit"]');
    await new Promise(r => setTimeout(r, 3000));
}

// ============= 核心功能函数 =============

/**
 * 提交 OTP 并重试
 */
async function submitOtpWithRetry(page, email, emailCredentials, password = '', maxAttempts = MAX_OTP_RETRIES) {
    let lastCode = '';
    const normalizedEmail = email.toLowerCase();
    
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (await isLoggedIn(page)) return 'LOGGED_IN';
        
        try {
            if (await page.locator('input[type="password"]').first().isVisible({ timeout: 1000 }).catch(() => false)) {
                if (password) {
                    await handlePasswordInput(page, password);
                    await new Promise(r => setTimeout(r, 3000));
                    if (await isLoggedIn(page)) return 'LOGGED_IN';
                } else {
                    throw new Error('已注册账号需要提供密码');
                }
            }
        } catch (_) {}
        
        console.log(`[OTP] 获取验证码 (尝试 ${attempt}/${maxAttempts})...`);
        
        if (attempt > 1) {
            try {
                const resendButton = page.locator('button[type="submit"][name="intent"][value="resend"]').first();
                if (await resendButton.isVisible({ timeout: 1000 }).catch(() => false)) {
                    console.log('[OTP] 点击重新发送验证码...');
                    await resendButton.click({ force: true });
                    await new Promise(r => setTimeout(r, 2000));
                }
            } catch (e) {}
        }
        
        let code;
        try {
            code = await wyx66Module.fetchEmailCode({
                email: normalizedEmail,
                clientId: emailCredentials.client_id,
                refreshToken: emailCredentials.refresh_token,
                excludeCode: lastCode,
                maxRetries: attempt === 1 ? 30 : 36,
                interval: 5000,
                onProgress: async (round, total) => {
                    if (round % 10 === 0) console.log(`[OTP] 轮询验证码: ${round}/${total}`);
                }
            });
        } catch (error) {
            console.error(`[OTP] 获取验证码失败: ${error.message}`);
            if (attempt === maxAttempts) throw error;
            continue;
        }
        
        lastCode = code;
        const selector = await findVisibleOtpSelector(page);
        
        if (selector === 'LOGGED_IN') return 'LOGGED_IN';
        if (selector === 'PASSWORD_INPUT') {
            if (password) {
                await handlePasswordInput(page, password);
                await new Promise(r => setTimeout(r, 3000));
                if (await isLoggedIn(page)) return 'LOGGED_IN';
                continue;
            } else {
                throw new Error('已注册账号需要提供密码');
            }
        }
        
        if (!selector) {
            console.log('[OTP] 未找到验证码输入框，等待...');
            await page.waitForTimeout(5000);
            continue;
        }
        
        console.log(`[OTP] 提交验证码: ${code}`);
        await clearAndType(page, selector, code);
        await new Promise(r => setTimeout(r, Math.random() * 1000 + 500));
        await humanClick(page, 'button[type="submit"]');
        await new Promise(r => setTimeout(r, 3000));
        
        if (await isLoggedIn(page)) return 'LOGGED_IN';
        if (!(await isOtpIncorrect(page))) {
            console.log('[OTP] 验证码验证成功');
            return lastCode;
        }
        console.log('[OTP] 验证码错误，等待新验证码...');
    }
    
    throw new Error(`验证码重试超过 ${maxAttempts} 次`);
}

/**
 * 从新标签页获取 Session 数据
 */
async function fetchSessionFromNewTab(page) {
    console.log('[Session] 打开新标签页获取 session 数据...');
    
    try {
        const sessionPage = await page.context().newPage();
        await sessionPage.goto('https://chatgpt.com/api/auth/session', {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });
        await new Promise(r => setTimeout(r, 3000));
        
        const bodyText = await sessionPage.evaluate(() => document.body?.innerText || '');
        await sessionPage.close();
        
        try {
            const sessionData = JSON.parse(bodyText);
            if (sessionData && sessionData.user) {
                console.log('[Session] ✅ 获取成功!');
                console.log('[Session] 用户:', sessionData.user?.email || sessionData.user?.name);
                console.log('[Session] Plan:', sessionData.account?.planType);
                console.log('[Session] AccessToken 长度:', (sessionData.accessToken || '').length);
                return sessionData;
            }
        } catch (_) {}
        
        console.log('[Session] ⚠️ 未获取到有效数据');
        return null;
    } catch (error) {
        console.error('[Session] 获取失败:', error.message);
        return null;
    }
}

/**
 * 从 client_secret 提取 fragment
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
 * 创建 Checkout Session 并生成 PayPal 长链接
 */
async function createCheckoutSession(page, accessToken) {
    console.log('[Checkout] 创建 Checkout Session...');
    
    try {
        const response = await page.request.post('https://chatgpt.com/backend-api/payments/checkout', {
            data: {
                entry_point: 'all_plans_pricing_modal',
                plan_name: 'chatgptplusplan',
                billing_details: {
                    country: 'US',
                    currency: 'USD'
                },
                promo_campaign: {
                    promo_campaign_id: 'plus-1-month-free',
                    is_coupon_from_query_param: false
                },
                check_card_proxy: true
            },
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'Origin': 'https://chatgpt.com',
                'Referer': 'https://chatgpt.com/',
                'Authorization': `Bearer ${accessToken}`
            }
        });
        
        console.log('[Checkout] HTTP 状态:', response.status());
        
        if (response.status() !== 200) {
            const body = await response.text();
            console.error('[Checkout] 请求失败:', body.substring(0, 500));
            return null;
        }
        
        const data = await response.json();
        
        console.log('[Checkout] ✅ 创建成功!');
        console.log(`[Checkout] Session ID: ${data.checkout_session_id}`);
        console.log(`[Checkout] UI Mode: ${data.checkout_ui_mode}`);
        console.log(`[Checkout] Processor: ${data.processor_entity}`);
        
        // 提取支付链接
        let paypalUrl = '';
        
        if (data.url && data.url.includes('#')) {
            paypalUrl = data.url;
            console.log('[Checkout] ✅ Hosted 模式 (PayPal 长链接)');
        } else if (data.client_secret) {
            const fragment = extractFragmentFromClientSecret(data.client_secret, data.checkout_session_id);
            if (fragment) {
                paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}${fragment}`;
                console.log('[Checkout] ✅ 从 client_secret 构造长链接');
            }
        }
        
        if (!paypalUrl) {
            paypalUrl = `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
            console.log('[Checkout] ⚠️ Custom 模式 (短链接)');
        }
        
        return {
            checkout_session_id: data.checkout_session_id,
            url: paypalUrl,
            ui_mode: data.checkout_ui_mode,
            processor_entity: data.processor_entity,
            payment_status: data.payment_status,
            client_secret: data.client_secret
        };
        
    } catch (error) {
        console.error('[Checkout] 创建失败:', error.message);
        return null;
    }
}

/**
 * 导出协议文件
 */
function exportProtocolFile(email, sessionData, checkoutData) {
    if (!fs.existsSync(exportDir)) {
        fs.mkdirSync(exportDir, { recursive: true });
    }
    
    const user = sessionData?.user || {};
    const account = sessionData?.account || {};
    const accessToken = sessionData?.accessToken || '';
    const sessionToken = sessionData?.sessionToken || '';
    
    const sub2apiData = {
        exported_at: new Date().toISOString(),
        email: email,
        chatgpt: {
            user: user,
            account: account,
            access_token: accessToken,
            session_token: sessionToken,
            expires: sessionData?.expires
        },
        checkout: checkoutData ? {
            session_id: checkoutData.checkout_session_id,
            url: checkoutData.url,
            ui_mode: checkoutData.ui_mode,
            processor_entity: checkoutData.processor_entity,
            paypal_url: checkoutData.url
        } : null
    };
    
    const filename = email.replace(/[@.]/g, '_');
    const filepath = path.join(exportDir, `${filename}_complete.json`);
    fs.writeFileSync(filepath, JSON.stringify(sub2apiData, null, 2), 'utf-8');
    
    console.log(`[Export] 协议文件已导出: ${filepath}`);
    
    if (checkoutData?.url) {
        const paypalFile = path.join(exportDir, `${filename}_paypal.txt`);
        fs.writeFileSync(paypalFile, checkoutData.url, 'utf-8');
        console.log(`[Export] PayPal 链接已保存: ${paypalFile}`);
    }
    
    return filepath;
}

/**
 * 保存所有数据到数据库
 */
async function saveAllToDatabase(email, sessionData, checkoutData, sessionId) {
    // 保存 Token
    const tokenData = {
        access_token: sessionData.accessToken || '',
        refresh_token: sessionData.sessionToken || '',
        id_token: '',
        token_type: 'Bearer',
        expires_in: sessionData.expires ? Math.floor((new Date(sessionData.expires) - Date.now()) / 1000) : 3600,
        account_id: sessionData.account?.id || sessionData.user?.id || '',
        user_id: sessionData.user?.id || '',
        plan_type: sessionData.account?.planType || 'plus',
        sub: sessionData.user?.sub || sessionData.user?.id || '',
        user_data: JSON.stringify(sessionData)
    };
    
    await db.saveAccessToken(email, tokenData, sessionId).catch(() => {});
    await db.markEmailRegistered(email).catch(() => {});
    
    // 保存 Checkout Session
    if (checkoutData) {
        try {
            await db.saveCheckoutSession(email, checkoutData);
            console.log('[DB] Checkout Session 已保存');
        } catch (e) {
            console.error('[DB] 保存 Checkout Session 失败:', e.message);
        }
    }
}

// ============= 主流程函数 =============

/**
 * 运行完整的登录 + PayPal 长链接生成流程
 * 
 * @param {string} email - 邮箱地址
 * @param {Object} options - 配置选项
 * @param {Object} options.emailCredentials - wyx66 API 凭证 { client_id, refresh_token }
 * @param {string} options.password - 邮箱密码（可选，已注册账号需要）
 * @param {string} options.proxyUrl - 代理 URL
 * @param {string} options.region - 地区
 * @param {string} options.sessionId - 会话 ID
 * @returns {Object} 结果对象
 */
async function runLoginAndCheckout(email, options = {}) {
    const { emailCredentials = {}, password = '', proxyUrl = '', region = 'US', sessionId = `gpt-pay-${Date.now()}` } = options;
    
    console.log('='.repeat(60));
    console.log(`[GPT+Paypal] 开始流程`);
    console.log(`[GPT+Paypal] 邮箱: ${email}`);
    console.log(`[GPT+Paypal] 会话ID: ${sessionId}`);
    console.log('='.repeat(60));
    
    let channel = null;
    let page = null;
    
    try {
        // 1. 打开浏览器
        console.log('[Step 1] 打开浏览器...');
        channel = await BrowserChannel.open({
            proxyUrl: proxyUrl,
            region: region,
            scope: 'openai',
            startUrl: 'https://chatgpt.com/auth/login',
            verifyProxy: false
        });
        page = await channel.getPage();
        console.log(`[Step 1] 浏览器已打开，窗口ID: ${channel.windowId}`);
        
        // 2. 导航到登录页
        console.log('[Step 2] 导航到登录页...');
        await page.goto('https://chatgpt.com/auth/login', { 
            waitUntil: 'domcontentloaded', 
            timeout: 120000 
        });
        await new Promise(r => setTimeout(r, 5000));
        
        // 3. 输入邮箱
        console.log('[Step 3] 等待邮箱输入框...');
        const emailSelector = await waitForEmailInput(page);
        
        if (emailSelector === 'LOGGED_IN') {
            console.log('[Step 3] 已登录');
        } else if (emailSelector) {
            console.log('[Step 3] 输入邮箱...');
            await clearAndType(page, emailSelector, email);
            await new Promise(r => setTimeout(r, Math.random() * 1000 + 500));
            await humanClick(page, 'button[type="submit"]');
            await new Promise(r => setTimeout(r, 3000));
        } else {
            throw new Error('未找到邮箱输入框');
        }
        
        // 4. 验证码流程
        console.log('[Step 4] 获取并提交验证码...');
        await submitOtpWithRetry(page, email, emailCredentials, password);
        
        // 5. 等待登录成功
        console.log('[Step 5] 等待登录成功...');
        
        if (await isEmailVerificationPage(page)) {
            console.log('[Step 5] 检测到邮箱验证页面，等待...');
            let maxWait = 120;
            while (maxWait > 0 && await isEmailVerificationPage(page)) {
                await page.waitForTimeout(1000);
                maxWait--;
            }
        }
        
        let maxWait = 60;
        while (maxWait > 0 && !(await isLoggedIn(page))) {
            await page.waitForTimeout(1000);
            maxWait--;
        }
        
        console.log('[Step 5] 当前 URL:', page.url());
        
        if (!(await isLoggedIn(page))) {
            throw new Error('等待登录成功超时');
        }
        
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 5000));
        
        // 6. 获取 Session 数据
        console.log('[Step 6] 获取 session 数据...');
        const sessionData = await fetchSessionFromNewTab(page);
        
        if (!sessionData || !sessionData.user) {
            throw new Error('无法获取 session 数据');
        }
        
        console.log('='.repeat(60));
        console.log('[Step 6] Session 获取成功!');
        console.log(`[Step 6] 用户: ${sessionData.user.name || sessionData.user.email}`);
        console.log(`[Step 6] Plan: ${sessionData.account?.planType || 'plus'}`);
        console.log('='.repeat(60));
        
        // 7. 创建 Checkout Session
        console.log('[Step 7] 生成 PayPal 长链接...');
        const checkoutData = await createCheckoutSession(page, sessionData.accessToken);
        
        console.log('='.repeat(60));
        console.log('[Result] ✅ 流程完成!');
        console.log('='.repeat(60));
        console.log(`[Result] 用户: ${sessionData.user.name || sessionData.user.email}`);
        console.log(`[Result] 邮箱: ${sessionData.user.email || email}`);
        console.log(`[Result] Plan: ${sessionData.account?.planType || 'plus'}`);
        
        if (checkoutData) {
            console.log(`[Result] Checkout ID: ${checkoutData.checkout_session_id}`);
            console.log(`[Result] UI Mode: ${checkoutData.ui_mode}`);
            console.log(`[Result] PayPal URL: ${checkoutData.url}`);
        }
        console.log('='.repeat(60));
        
        // 8. 保存结果
        console.log('[Step 8] 保存结果...');
        await saveAllToDatabase(email, sessionData, checkoutData, sessionId);
        
        const exportPath = exportProtocolFile(email, sessionData, checkoutData);
        
        return {
            success: true,
            email,
            sessionId,
            session: sessionData,
            checkout: checkoutData,
            exportPath
        };
        
    } catch (error) {
        const errorMessage = error?.message || String(error);
        
        console.error('='.repeat(60));
        console.error(`[GPT+Paypal] 流程失败: ${errorMessage}`);
        console.error('='.repeat(60));
        
        if (page) {
            try {
                await page.screenshot({ path: `error_${Date.now()}.png` });
                console.log(`[Error] 截图已保存: error_${Date.now()}.png`);
            } catch (e) {}
        }
        
        return { success: false, email, sessionId, error: errorMessage };
        
    } finally {
        console.log('[Step 9] 清理资源...');
        if (channel) {
            try { await channel.close(); } catch (e) {}
        }
        console.log('[Step 9] 完成');
    }
}

// ============= 导出 =============

module.exports = {
    // 主流程
    runLoginAndCheckout,
    
    // 核心功能
    createCheckoutSession,
    fetchSessionFromNewTab,
    submitOtpWithRetry,
    
    // 辅助函数
    extractFragmentFromClientSecret,
    exportProtocolFile,
    
    // 常量
    OTP_INPUT_SELECTORS,
    EMAIL_INPUT_SELECTORS,
    MAX_OTP_RETRIES
};

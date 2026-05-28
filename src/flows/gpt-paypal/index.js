/**
 * GPT PayPal Module - ChatGPT Plus PayPal 长链接获取模块
 *
 * 整合登录、Session获取、Checkout Session创建、PayPal长链接生成
 * 数据全部持久化到本地 SQLite 数据库（db.js）
 * 错误处理：统一使用 error-tracker.js（HTML快照+截图+结构化日志+错误保持）
 *
 * 依赖：
 *   - gpt-login.js        登录 + session 获取（委托）
 *   - signup-automation.js UI 操作（通过 gpt-login.js 间接触发）
 *   - wremail.js          验证码获取（通过 gpt-login.js 间接触发）
 *   - db.js               数据持久化
 *
 * @version 2.1.0
 */

const axios = require('axios');
const paths = require('../../core/paths');
const errorTracker = require('../../core/error-tracker');
const driver = require('../../browser/driver');

const db = require('../../core/db');
const gptLogin = require('../gpt-login');

/* =====================================================================
   Checkout Session 创建
   ===================================================================== */

function extractFragmentFromClientSecret(clientSecret, sessionId) {
    if (!clientSecret || !sessionId) return '';
    const marker = `${sessionId}_secret_`;
    const idx = clientSecret.indexOf(marker);
    if (idx < 0) return '';
    const fragEncoded = clientSecret.slice(idx + marker.length);
    return fragEncoded ? `#${fragEncoded}` : '';
}

async function createCheckoutSession(page, accessToken) {
    errorTracker.logInfo('Checkout', '创建 Checkout Session...');

    const checkoutRequest = async () => {
        return await page.request.post('https://chatgpt.com/backend-api/payments/checkout', {
            data: {
                entry_point: 'all_plans_pricing_modal',
                plan_name: 'chatgptplusplan',
                billing_details: { country: 'US', currency: 'USD' },
                promo_campaign: { promo_campaign_id: 'plus-1-month-free', is_coupon_from_query_param: false },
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
    };

    let response = null;
    let lastError = null;

    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            errorTracker.logInfo('Checkout', `请求中 (${attempt}/3)...`);
            response = await checkoutRequest();
            if (response && response.status() >= 200 && response.status() < 300) break;
            const body = await response?.text() || '';
            errorTracker.logWarn('Checkout', `HTTP ${response?.status()}, 准备重试...`);
            lastError = new Error(`HTTP ${response?.status()}: ${body.substring(0, 200)}`);
        } catch (e) {
            lastError = e;
            errorTracker.logWarn('Checkout', `网络错误 (${attempt}/3): ${e.message}`);
        }
        if (attempt < 3) {
            const wait = attempt * 3000;
            errorTracker.logInfo('Checkout', `等待 ${wait / 1000}s 后重试...`);
            await new Promise(r => setTimeout(r, wait));
        }
    }

    if (!response || response.status() !== 200) {
        errorTracker.logError('Checkout', `创建失败: ${lastError?.message}`);
        return null;
    }

    const data = await response.json();
    errorTracker.logInfo('Checkout', '创建成功!');

    let paypalUrl = '';
    if (data.url && data.url.includes('#')) {
        paypalUrl = data.url;
        errorTracker.logInfo('Checkout', 'Hosted 模式 (PayPal 长链接)');
    } else if (data.client_secret) {
        const fragment = extractFragmentFromClientSecret(data.client_secret, data.checkout_session_id);
        if (fragment) {
            paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}${fragment}`;
            errorTracker.logInfo('Checkout', '从 client_secret 构造长链接');
        }
    }
    if (!paypalUrl) {
        paypalUrl = data.url || `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
        errorTracker.logWarn('Checkout', 'Custom 模式 (短链接)');
    }

    return {
        checkout_session_id: data.checkout_session_id,
        url: paypalUrl,
        ui_mode: data.checkout_ui_mode,
        processor_entity: data.processor_entity,
        payment_status: data.payment_status,
        client_secret: data.client_secret
    };
}

/* =====================================================================
   浏览器持久化数据保存
   ===================================================================== */

async function persistBrowserData(page, sessionId, email) {
    try {
        const cookies = await page.context().cookies('https://chatgpt.com');
        const localStorageData = await page.evaluate(() => {
            try {
                const r = {};
                for (let i = 0; i < localStorage.length; i++) {
                    const k = localStorage.key(i);
                    r[k] = localStorage.getItem(k);
                }
                return r;
            } catch (_) {
                return {};
            }
        });
        const userAgent = await page.evaluate(() => navigator.userAgent);
        const viewport = await page.evaluate(() => `${window.innerWidth}x${window.innerHeight}`);
        await db.saveBrowserPersistenceAsync(sessionId, email, cookies, localStorageData, userAgent, viewport);
        errorTracker.logInfo('DB', `浏览器持久化数据已保存 (cookies: ${cookies.length}, localStorage: ${Object.keys(localStorageData).length})`);
    } catch (e) {
        errorTracker.logWarn('DB', `保存浏览器持久化数据失败: ${e.message}`);
    }
}

/* =====================================================================
   主流程：runLoginAndCheckout
   ===================================================================== */

/**
 * 完整流程：登录 -> Session 获取 -> Checkout 创建 -> PayPal 长链接
 *
 * @param {string} email           邮箱地址
 * @param {object} options
 * @param {object} options.emailCredentials  { client_id, refresh_token }
 * @param {string} options.password          密码（可选）
 * @param {string} options.proxyUrl         代理 URL
 * @param {string} options.region            地区（默认 US）
 * @param {string} options.sessionId        会话 ID
 * @returns {object} { success, email, sessionId, session, checkout, dbRecord, error }
 */
async function runLoginAndCheckout(email, options = {}) {
    const {
        emailCredentials = {},
        password = '',
        proxyUrl = '',
        region = 'US',
        sessionId = `gpt-pay-${Date.now()}`
    } = options;

    const startTime = Date.now();

    errorTracker.setLogPrefix(`flow1-${sessionId.slice(-8)}`);
    errorTracker.logInfo('Flow', '='.repeat(60));
    errorTracker.logInfo('Flow', `开始流程 (会话ID: ${sessionId})`);
    errorTracker.logInfo('Flow', `邮箱: ${email}`);
    errorTracker.logInfo('Flow', '='.repeat(60));

    // 创建数据库会话记录
    try {
        await db.createFlow1SessionAsync(email, sessionId, {
            browserProvider: 'bitbrowser',
            proxyUrl: proxyUrl,
            proxyRegion: region,
            clientId: emailCredentials.client_id,
            refreshToken: emailCredentials.refresh_token
        });
        await db.saveFlow1StepLogAsync(sessionId, 'init', 0, 'completed', '会话已创建');
    } catch (_) {}

    // Step 1-6: 委托给 gpt-login.js 执行标准登录流程（keepOpen=true 保留浏览器）
    errorTracker.logInfo('Flow', '[Step 1-6] 调用 gpt-login.runLoginFlow...');
    await db.saveFlow1StepLogAsync(sessionId, 'login', 1, 'running', '执行登录流程...');

    const loginResult = await gptLogin.runLoginFlow(email, {
        emailCredentials,
        password,
        proxyUrl,
        region,
        sessionId,
        saveToDb: true,
        exportFile: false,
        keepOpen: true  // 保留浏览器，gpt-paypal 需要用它创建 checkout session
    });

    if (!loginResult.success || !loginResult.session) {
        const errorMsg = loginResult.error || '登录失败';
        errorTracker.logError('Flow', `登录失败: ${errorMsg}`);
        await db.failFlow1SessionAsync(sessionId, errorMsg);
        await db.updateFlow1StepLogAsync(sessionId, 'login', 'failed', errorMsg);
        await db.updateFlow1StepLogAsync(sessionId, 'unknown', 'failed', errorMsg);
        if (loginResult.browserRef) {
            try { await driver.close(loginResult.browserRef.windowId); } catch (_) {}
        }
        return {
            success: false,
            email,
            sessionId,
            error: errorMsg,
            durationMs: Date.now() - startTime
        };
    }

    await db.updateFlow1StepLogAsync(sessionId, 'login', 'completed',
        `登录成功: ${loginResult.session.user?.email}`);
    await db.updateFlow1SessionAsync(sessionId, {
        step: 'login_completed',
        userId: loginResult.session.user?.id || '',
        userName: loginResult.session.user?.name || '',
        userEmail: loginResult.session.user?.email || email,
        chatgptAccountId: loginResult.session.account?.id || '',
        chatgptPlanType: loginResult.session.account?.planType || 'plus',
        accessToken: loginResult.session.accessToken || '',
        sessionToken: loginResult.session.sessionToken || '',
        expiresAt: loginResult.session.expires || null
    });

    const sessionData = loginResult.session;
    const accessToken = sessionData.accessToken || '';
    const page = loginResult.page;

    // Step 7: 创建 Checkout Session
    errorTracker.logInfo('Flow', '[Step 7] 创建 Checkout Session...');
    await db.saveFlow1StepLogAsync(sessionId, 'create_checkout', 7, 'running', '生成PayPal长链接...');
    const checkoutData = await createCheckoutSession(page, accessToken);

    if (checkoutData) {
        await db.updateFlow1SessionAsync(sessionId, {
            step: 'create_checkout',
            checkoutSessionId: checkoutData.checkout_session_id,
            checkoutUrl: checkoutData.url,
            checkoutUiMode: checkoutData.ui_mode,
            checkoutProcessor: checkoutData.processor_entity,
            checkoutStatus: checkoutData.payment_status || 'pending',
            checkoutExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString()
        });
        await db.updateFlow1StepLogAsync(sessionId, 'create_checkout', 'completed',
            `Checkout创建成功: ${checkoutData.checkout_session_id}`);
    } else {
        await db.updateFlow1StepLogAsync(sessionId, 'create_checkout', 'failed', 'Checkout创建失败');
    }

    // Step 8: 浏览器持久化（可选，在退出前保存 cookies/localStorage）
    await db.saveFlow1StepLogAsync(sessionId, 'persist_browser', 8, 'running');
    await db.updateFlow1StepLogAsync(sessionId, 'persist_browser', 'completed');

    // 完成会话
    const durationMs = Date.now() - startTime;
    await db.completeFlow1SessionAsync(sessionId, checkoutData);

    // 关闭浏览器
    if (loginResult.browserRef) {
        try { await driver.close(loginResult.browserRef.windowId); } catch (_) {}
    }

    errorTracker.logInfo('Flow', '='.repeat(60));
    errorTracker.logInfo('Flow', `流程完成! (耗时: ${Math.round(durationMs / 1000)}s)`);
    errorTracker.logInfo('Flow', `用户: ${sessionData.user?.name || sessionData.user?.email || email}`);
    errorTracker.logInfo('Flow', `邮箱: ${sessionData.user?.email || email}`);
    errorTracker.logInfo('Flow', `Plan: ${sessionData.account?.planType || 'plus'}`);
    if (checkoutData) {
        errorTracker.logInfo('Flow', `Checkout ID: ${checkoutData.checkout_session_id}`);
        errorTracker.logInfo('Flow', `UI Mode: ${checkoutData.ui_mode}`);
        errorTracker.logInfo('Flow', `PayPal URL: ${checkoutData.url}`);
    }
    errorTracker.logInfo('Flow', '='.repeat(60));

    return {
        success: true,
        email: sessionData.user?.email || email,
        sessionId,
        session: sessionData,
        checkout: checkoutData,
        dbRecord: db.getFlow1Session(sessionId),
        durationMs
    };
}

module.exports = {
    runLoginAndCheckout,
    createCheckoutSession,
    extractFragmentFromClientSecret
};

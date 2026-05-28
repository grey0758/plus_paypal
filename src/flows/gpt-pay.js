/**
 * GPT 登录 + PayPal 长链接生成模块
 *
 * 完整流程：登录获取 session → 请求 /backend-api/payments/checkout → 生成 PayPal 长链接
 * 错误处理：统一使用 error-tracker.js
 */

const path = require('path');
const fs = require('fs');
const paths = require('../core/paths');

const driver = require('../browser/driver');
const wremail = require('../services/wremail');
const db = require('../core/db');
const errorTracker = require('../core/error-tracker');

const OTP_INPUT_SELECTORS = [
    'input[autocomplete="one-time-code"]',
    'input[inputmode="numeric"]',
    'input[name="code"]',
    'input[type="tel"]',
    'input[type="text"]'
];

const MAX_OTP_RETRIES = 5;

// ============= 辅助函数 =============

async function humanType(page, selector, text) {
    await page.focus(selector);
    for (const char of text) {
        await page.type(selector, char, { delay: Math.random() * 100 + 50 });
    }
}

async function humanClick(page, selector) {
    const element = await page.waitForSelector(selector, { visible: true });
    await element.hover();
    await new Promise(r => setTimeout(r, Math.random() * 500 + 200));
    await element.click();
}

async function clearAndType(page, selector, text) {
    const input = page.locator(selector).first();
    await input.waitFor({ state: 'visible', timeout: 30000 });
    await input.click({ clickCount: 3 });
    await input.fill('');
    await new Promise(r => setTimeout(r, Math.random() * 400 + 150));
    await humanType(page, selector, text);
}

async function isOtpIncorrect(page) {
    const errorPatterns = ['代码不正确', 'code incorrect', 'the code is incorrect', 'invalid code', 'incorrect code'];
    try {
        const bodyText = String(await page.textContent('body', { timeout: 4000 }).catch(() => '') || '').toLowerCase();
        return errorPatterns.some(pattern => bodyText.includes(pattern.toLowerCase()));
    } catch (_) { return false; }
}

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

async function isEmailVerificationPage(page) {
    try {
        return page.url().includes('/email-verification');
    } catch (_) { return false; }
}

async function waitForEmailInput(page, timeout = 60000) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (await isLoggedIn(page)) return 'LOGGED_IN';
        
        const emailSelectors = ['input[type="email"]', 'input[name="email"]', 'input[placeholder*="email" i]'];
        for (const selector of emailSelectors) {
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

async function handlePasswordInput(page, password) {
    console.log('[Login] 输入密码...');
    const passwordInput = page.locator('input[type="password"]').first();
    await passwordInput.waitFor({ state: 'visible', timeout: 30000 });
    await clearAndType(page, 'input[type="password"]', password);
    await new Promise(r => setTimeout(r, Math.random() * 500 + 300));
    await humanClick(page, 'button[type="submit"]');
    await new Promise(r => setTimeout(r, 3000));
}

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
            const result = await wremail.getCode(normalizedEmail, emailCredentials.client_id, emailCredentials.refresh_token, (round) => {
                if (round % 10 === 0) console.log(`[OTP] 轮询验证码: ${round}...`);
            });
            if (!result) throw new Error('未获取到验证码');
            code = result.code;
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

// ============= Session 获取 =============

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

// ============= PayPal 长链接生成 =============

function extractFragmentFromClientSecret(clientSecret, sessionId) {
    if (!clientSecret || !sessionId) return '';
    const marker = `${sessionId}_secret_`;
    const idx = clientSecret.indexOf(marker);
    if (idx < 0) return '';
    const fragEncoded = clientSecret.slice(idx + marker.length);
    return fragEncoded ? `#${fragEncoded}` : '';
}

async function createCheckoutSession(page, accessToken) {
    console.log('[Checkout] 创建 Checkout Session...');
    
    try {
        // 在当前页面发送请求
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

// ============= 导出协议文件 =============

function exportProtocolFile(email, sessionData, checkoutData) {
    const exportDir = paths.EXPORTS_DIR;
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
    
    // 单独保存 PayPal 链接
    if (checkoutData?.url) {
        const paypalFile = path.join(exportDir, `${filename}_paypal.txt`);
        fs.writeFileSync(paypalFile, checkoutData.url, 'utf-8');
        console.log(`[Export] PayPal 链接已保存: ${paypalFile}`);
    }
    
    return filepath;
}

// ============= 主流程 =============

async function runLoginAndCheckout(email, options = {}) {
    const { emailCredentials = {}, password = '', proxyUrl = '', region = 'US', sessionId = `gpt-pay-${Date.now()}` } = options;

    errorTracker.setLogPrefix(`gpt-pay-${sessionId.slice(-8)}`);
    errorTracker.logInfo('Flow', '='.repeat(60));
    errorTracker.logInfo('Flow', `开始流程`);
    errorTracker.logInfo('Flow', `邮箱: ${email}`);
    errorTracker.logInfo('Flow', `会话ID: ${sessionId}`);
    errorTracker.logInfo('Flow', '='.repeat(60));

    let browserRef = null;
    let page = null;

    try {
        // 1. 打开浏览器
        errorTracker.logInfo('Step', '[Step 1] 打开浏览器...');
        browserRef = await driver.open({
            proxyUrl,
            region,
            scope: 'openai',
            startUrl: 'https://chatgpt.com/auth/login'
        });
        page = browserRef.page;
        errorTracker.logInfo('Step', `[Step 1] 浏览器已打开，窗口ID: ${browserRef.windowId}`);
        
        // 2. 导航到登录页
        errorTracker.logInfo('Step', '[Step 2] 导航到登录页...');
        await page.goto('https://chatgpt.com/auth/login', {
            waitUntil: 'domcontentloaded',
            timeout: 120000
        });
        await new Promise(r => setTimeout(r, 5000));

        // 3. 输入邮箱
        errorTracker.logInfo('Step', '[Step 3] 等待邮箱输入框...');
        const emailSelector = await waitForEmailInput(page);

        if (emailSelector === 'LOGGED_IN') {
            errorTracker.logInfo('Step', '[Step 3] 已登录');
        } else if (emailSelector) {
            errorTracker.logInfo('Step', '[Step 3] 输入邮箱...');
            await clearAndType(page, emailSelector, email);
            await new Promise(r => setTimeout(r, Math.random() * 1000 + 500));
            await humanClick(page, 'button[type="submit"]');
            await new Promise(r => setTimeout(r, 3000));
        } else {
            throw new errorTracker.LoginError('未找到邮箱输入框', 'NAVIGATE_EMAIL_NOT_FOUND', 'input_email');
        }

        // 4. 验证码流程
        errorTracker.logInfo('Step', '[Step 4] 获取并提交验证码...');
        await submitOtpWithRetry(page, email, emailCredentials, password);

        // 5. 等待登录成功
        errorTracker.logInfo('Step', '[Step 5] 等待登录成功...');

        if (await isEmailVerificationPage(page)) {
            errorTracker.logInfo('Step', '[Step 5] 检测到邮箱验证页面，等待...');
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

        errorTracker.logInfo('Step', `[Step 5] 当前 URL: ${page.url()}`);

        if (!(await isLoggedIn(page))) {
            throw new errorTracker.LoginError('等待登录成功超时', 'SESSION_LOGIN_TIMEOUT', 'wait_login');
        }

        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 5000));

        // 6. 获取 session 数据
        errorTracker.logInfo('Step', '[Step 6] 获取 session 数据...');
        const sessionData = await fetchSessionFromNewTab(page);

        if (!sessionData || !sessionData.user) {
            throw new errorTracker.LoginError('无法获取 session 数据', 'API_SESSION_FAILED', 'fetch_session');
        }

        errorTracker.logInfo('Flow', '='.repeat(60));
        errorTracker.logInfo('Flow', 'Session 获取成功!');
        errorTracker.logInfo('Flow', `用户: ${sessionData.user.name || sessionData.user.email}`);
        errorTracker.logInfo('Flow', `Plan: ${sessionData.account?.planType || 'plus'}`);
        errorTracker.logInfo('Flow', '='.repeat(60));

        // 7. 创建 Checkout Session
        errorTracker.logInfo('Step', '[Step 7] 生成 PayPal 长链接...');
        const checkoutData = await createCheckoutSession(page, sessionData.accessToken);

        errorTracker.logInfo('Flow', '='.repeat(60));
        errorTracker.logInfo('Flow', '✅ 流程完成!');
        errorTracker.logInfo('Flow', `用户: ${sessionData.user.name || sessionData.user.email}`);
        errorTracker.logInfo('Flow', `邮箱: ${sessionData.user.email || email}`);
        errorTracker.logInfo('Flow', `Plan: ${sessionData.account?.planType || 'plus'}`);
        errorTracker.logInfo('Flow', `AccessToken 长度: ${(sessionData.accessToken || '').length}`);
        if (checkoutData) {
            errorTracker.logInfo('Flow', `Checkout ID: ${checkoutData.checkout_session_id}`);
            errorTracker.logInfo('Flow', `UI Mode: ${checkoutData.ui_mode}`);
            errorTracker.logInfo('Flow', `Processor: ${checkoutData.processor_entity}`);
            errorTracker.logInfo('Flow', `PayPal URL: ${checkoutData.url}`);
        }
        errorTracker.logInfo('Flow', '='.repeat(60));

        // 8. 保存结果
        errorTracker.logInfo('Step', '[Step 8] 保存结果...');

        const user = sessionData.user || {};
        const account = sessionData.account || {};
        db.saveFlow1Session(email, sessionData, sessionId, {
            accessToken: sessionData.accessToken || '',
            refreshToken: sessionData.sessionToken || '',
            idToken: '',
            sessionToken: sessionData.sessionToken || '',
            expiresAt: sessionData.expires || null,
            expiresIn: sessionData.expires ? Math.floor((new Date(sessionData.expires) - Date.now()) / 1000) : 3600,
            userId: user.id || '',
            userName: user.name || '',
            userEmail: user.email || '',
            chatgptAccountId: account.id || user.id || '',
            chatgptPlanType: account.planType || 'plus',
            userData: JSON.stringify(sessionData),
            emailStatus: 'registered',
            status: 'completed',
            step: checkoutData ? 'checkout_done' : 'login_done'
        });

        if (checkoutData) {
            db.saveFlow1Session(email, null, sessionId, {
                checkoutSessionId: checkoutData.checkout_session_id,
                checkoutUrl: checkoutData.url,
                checkoutUiMode: checkoutData.ui_mode,
                checkoutProcessor: checkoutData.processor_entity,
                checkoutStatus: checkoutData.payment_status || 'pending',
                checkoutExpiresAt: checkoutData.expires_at || null,
                paypalLongUrl: checkoutData.url || null,
                step: 'checkout_done',
                status: 'completed'
            });
            errorTracker.logInfo('Step', 'Checkout Session 已保存到 flow1_sessions');
        }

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
        errorTracker.logError('Flow', `流程失败: ${errorMessage}`);

        await errorTracker.handleError(sessionId, 'gpt_pay_failed', error, page, browserRef, {
            email,
            errorCode: error.code || 'UNKNOWN',
            keepWindowOpen: true,
            keepOpenMs: 60000
        });

        return { success: false, email, sessionId, error: errorMessage };

    } finally {
        errorTracker.logInfo('Step', '[Step 9] 清理资源...');
        if (browserRef) {
            try { await driver.close(browserRef.windowId); } catch (e) {}
        }
        errorTracker.logInfo('Flow', '完成');
    }
}

module.exports = { runLoginAndCheckout };

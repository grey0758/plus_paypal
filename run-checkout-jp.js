/**
 * Step 7 + Step 8 脚本 (JP BitBrowser 模式)
 *
 * 使用用户已有的成功标准流程：
 * - 通过 BitBrowser 打开 jp-ydy001 窗口（JP 浏览器）
 * - 复用数据库中已有的 session/token（第一个邮箱已完成 Step 1-5）
 * - 直接执行 Step 7（创建 Checkout）+ Step 8（持久化）
 *
 * 使用方式:
 *   node run-checkout-jp.js                    # 自动找第一个有 token 无 checkout 的账号
 *   node run-checkout-jp.js <email>          # 指定邮箱
 */

require('dotenv').config();

const db = require('./src/core/db');
const driver = require('./src/browser/driver');
const errorTracker = require('./src/core/error-tracker');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function randomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

async function main() {
    const targetEmail = process.argv[2];

    errorTracker.logInfo('CheckoutJP', '='.repeat(60));
    errorTracker.logInfo('CheckoutJP', '  Step 7 + Step 8 脚本 (JP BitBrowser 模式)');
    errorTracker.logInfo('CheckoutJP', '  使用 BitBrowser JP 窗口，复用已有 session/token');
    errorTracker.logInfo('CheckoutJP', '='.repeat(60));

    // 找到目标账号
    let session;
    if (targetEmail) {
        session = db.getFlow1SessionByEmail(targetEmail);
        if (!session) {
            errorTracker.logError('CheckoutJP', `未找到邮箱 ${targetEmail} 的 session`);
            db.close();
            process.exit(1);
        }
    } else {
        const all = db.query(`
            SELECT * FROM flow1_sessions
            WHERE access_token IS NOT NULL
              AND access_token != ''
              AND (checkout_session_id IS NULL OR checkout_session_id = '')
            ORDER BY created_at ASC
            LIMIT 1
        `);
        if (all.length === 0) {
            errorTracker.logError('CheckoutJP', '没有找到有 token 但无 checkout 的账号');
            db.close();
            process.exit(1);
        }
        session = all[0];
    }

    const { session_id, email, access_token, user_name, user_email, chatgpt_plan_type, expires_at } = session;

    if (!access_token) {
        errorTracker.logError('CheckoutJP', '该账号没有 access_token');
        db.close();
        process.exit(1);
    }

    if (expires_at && new Date(expires_at) < new Date()) {
        errorTracker.logError('CheckoutJP', `Token 已过期: ${expires_at}`);
        db.close();
        process.exit(1);
    }

    errorTracker.logInfo('CheckoutJP', `目标邮箱: ${email}`);
    errorTracker.logInfo('CheckoutJP', `Session ID: ${session_id}`);
    errorTracker.logInfo('CheckoutJP', `Token 长度: ${access_token.length}`);
    errorTracker.logInfo('CheckoutJP', `用户: ${user_name || user_email}`);
    errorTracker.logInfo('CheckoutJP', `Plan: ${chatgpt_plan_type}`);

    let browserRef = null;

    try {
        // ==================== Step 7: 通过 BitBrowser JP 窗口创建 Checkout ====================
        errorTracker.logInfo('Step7', '[Step 7] 打开 BitBrowser JP 窗口...');

        // 使用白名单模式，打开 jp-ydy001 窗口（JP 浏览器）
        browserRef = await driver.openWhitelist('jp', {
            startUrl: 'https://chatgpt.com'
        });

        const page = browserRef.page;
        errorTracker.logInfo('Step7', `窗口已打开: id=${browserRef.windowId}, proxy=${browserRef.proxy || '(无)'}`);

        // 等待页面加载
        try {
            await page.waitForLoadState('domcontentloaded', { timeout: 30000 });
        } catch (e) {
            errorTracker.logWarn('Step7', `页面加载等待: ${e.message}`);
        }
        await sleep(randomDelay(3000, 6000));

        // 检查 cookies 状态
        const cookies = await page.context().cookies('https://chatgpt.com');
        const authCookies = cookies.filter(c => c.name.includes('auth') || c.name.includes('session') || c.name.includes('csrf') || c.name.includes('token'));
        errorTracker.logInfo('Step7', `Cookies 总数: ${cookies.length}, 认证相关: ${authCookies.length}`);
        if (authCookies.length === 0) {
            errorTracker.logWarn('Step7', '无认证 cookie，建议先访问 chatgpt.com 登录');
        }

        // 导航到 chatgpt.com 确保会话上下文
        errorTracker.logInfo('Step7', '导航到 chatgpt.com...');
        await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(randomDelay(3000, 6000));

        // 检查是否已登录
        const url = page.url();
        if (url.includes('auth/login')) {
            errorTracker.logWarn('Step7', '未登录，跳过 Step 7');
        } else {
            errorTracker.logInfo('Step7', `已登录: ${url}`);
        }

        // 创建 Checkout Session（通过页面内 fetch，保持浏览器完整上下文）
        errorTracker.logInfo('Checkout', '创建 Checkout Session...');

        const checkoutPayload = {
            entry_point: 'all_plans_pricing_modal',
            plan_name: 'chatgptplusplan',
            billing_details: { country: 'US', currency: 'USD' },
            promo_campaign: { promo_campaign_id: 'plus-1-month-free', is_coupon_from_query_param: false },
            check_card_proxy: true
        };

        let checkoutData = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                errorTracker.logInfo('Checkout', `请求中 (${attempt}/3)...`);

                const result = await page.evaluate(async (payload) => {
                    try {
                        const resp = await fetch('https://chatgpt.com/backend-api/payments/checkout', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Accept': 'application/json'
                            },
                            body: JSON.stringify(payload),
                            credentials: 'include'
                        });
                        const text = await resp.text();
                        return { status: resp.status, body: text };
                    } catch (e) {
                        return { status: 0, body: e.message };
                    }
                }, checkoutPayload);

                const status = result.status;
                const body = result.body;

                if (status === 200) {
                    const data = JSON.parse(body);
                    errorTracker.logInfo('Checkout', `HTTP 200 - 创建成功!`);

                    let paypalUrl = '';
                    if (data.url?.includes('#')) {
                        paypalUrl = data.url;
                        errorTracker.logInfo('Checkout', '模式: Hosted (PayPal 长链接)');
                    } else if (data.client_secret) {
                        const marker = `${data.checkout_session_id}_secret_`;
                        const idx = data.client_secret.indexOf(marker);
                        if (idx >= 0) {
                            const frag = data.client_secret.slice(idx + marker.length);
                            if (frag) {
                                paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}#${frag}`;
                                errorTracker.logInfo('Checkout', '模式: 从 client_secret 构造长链接');
                            }
                        }
                    }
                    if (!paypalUrl) {
                        paypalUrl = data.url || `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
                        errorTracker.logWarn('Checkout', `模式: 短链接`);
                    }

                    checkoutData = {
                        checkout_session_id: data.checkout_session_id,
                        url: paypalUrl,
                        ui_mode: data.checkout_ui_mode,
                        processor_entity: data.processor_entity,
                        payment_status: data.payment_status
                    };
                    break;
                }

                errorTracker.logWarn('Checkout', `HTTP ${status}: ${body.slice(0, 300)}`);

                if (status === 403 || status === 429) {
                    errorTracker.logError('Checkout', `被限流 (HTTP ${status})`);
                    break;
                }
            } catch (e) {
                errorTracker.logWarn('Checkout', `尝试 ${attempt}/3 失败: ${e.message}`);
            }

            if (attempt < 3) {
                const wait = attempt * 5000;
                errorTracker.logInfo('Checkout', `等待 ${wait / 1000}s...`);
                await sleep(wait);
            }
        }

        if (!checkoutData) {
            errorTracker.logError('Step7', 'Checkout 创建失败');
            db.close();
            process.exit(1);
        }

        // 保存浏览器持久化数据（Step 8 的一部分）
        try {
            const allCookies = await page.context().cookies('https://chatgpt.com');
            const localStorageData = await page.evaluate(() => {
                try {
                    const r = {};
                    for (let i = 0; i < localStorage.length; i++) {
                        r[localStorage.key(i)] = localStorage.getItem(localStorage.key(i));
                    }
                    return r;
                } catch (_) { return {}; }
            });
            const userAgent = await page.evaluate(() => navigator.userAgent);
            const viewport = `${window.innerWidth}x${window.innerHeight}`;

            await db.saveBrowserPersistence(session_id, email, allCookies, localStorageData, userAgent, viewport);
            errorTracker.logInfo('Step8', `持久化: cookies=${allCookies.length}, localStorage=${Object.keys(localStorageData).length}`);
        } catch (e) {
            errorTracker.logWarn('Step8', `持久化失败: ${e.message}`);
        }

        // ==================== Step 8: 持久化 Checkout 数据 ====================
        errorTracker.logInfo('Step8', '[Step 8] 持久化 Checkout 数据...');

        const expiresCheckout = new Date(Date.now() + 30 * 60 * 1000).toISOString();

        db.updateFlow1Session(session_id, {
            status: 'pending_payment',
            step: 'create_checkout',
            checkoutSessionId: checkoutData.checkout_session_id,
            checkoutUrl: checkoutData.url,
            checkoutUiMode: checkoutData.ui_mode,
            checkoutProcessor: checkoutData.processor_entity,
            checkoutStatus: checkoutData.payment_status || 'pending',
            checkoutExpiresAt: expiresCheckout
        });

        db.saveFlow1StepLog(session_id, 'create_checkout', 7, 'completed',
            `cs: ${checkoutData.checkout_session_id?.slice(-20)}`);

        db.completeFlow1Session(session_id, checkoutData);

        // ==================== 结果 ====================
        errorTracker.logInfo('Result', '='.repeat(60));
        errorTracker.logInfo('Result', '  ✅ 长链接获取成功!');
        errorTracker.logInfo('Result', `  邮箱: ${email}`);
        errorTracker.logInfo('Result', `  CS ID: ${checkoutData.checkout_session_id}`);
        errorTracker.logInfo('Result', `  UI Mode: ${checkoutData.ui_mode}`);
        errorTracker.logInfo('Result', `  Processor: ${checkoutData.processor_entity}`);
        errorTracker.logInfo('Result', `  Status: ${checkoutData.payment_status}`);
        errorTracker.logInfo('Result', `  过期时间: ${new Date(expiresCheckout).toLocaleString('zh-CN', { hour12: false })}`);
        errorTracker.logInfo('Result', `  PayPal URL:`);
        errorTracker.logInfo('Result', `  ${checkoutData.url}`);
        errorTracker.logInfo('Result', '='.repeat(60));

    } catch (e) {
        errorTracker.logError('CheckoutJP', `失败: ${e.message}`);
        console.error(e.stack);
    } finally {
        if (browserRef) {
            try { await driver.close(browserRef.windowId); } catch (_) {}
        }
        db.close();
    }
}

if (require.main === module) {
    main().catch(e => {
        console.error('Fatal:', e.message);
        try { db.close(); } catch (_) {}
        process.exit(1);
    });
}

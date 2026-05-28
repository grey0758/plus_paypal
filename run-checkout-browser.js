/**
 * Step 7 + Step 8 脚本 (浏览器模式)
 *
 * 通过 Playwright 浏览器上下文发起 checkout 请求，
 * 利用浏览器已有的 cookies 和会话状态。
 *
 * 使用方式:
 *   node run-checkout-browser.js                    # 自动找第一个有 token 无 checkout 的账号
 *   node run-checkout-browser.js <email>          # 指定邮箱
 */

require('dotenv').config();

const db = require('./src/core/db');
const driver = require('./src/browser/driver');
const errorTracker = require('./src/core/error-tracker');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
    const targetEmail = process.argv[2];

    errorTracker.logInfo('CheckoutBrowser', '='.repeat(60));
    errorTracker.logInfo('CheckoutBrowser', '  Step 7 + Step 8 (浏览器模式)');
    errorTracker.logInfo('CheckoutBrowser', '  通过 Playwright 浏览器上下文发起 checkout');
    errorTracker.logInfo('CheckoutBrowser', '='.repeat(60));

    // 找到目标账号
    let session;
    if (targetEmail) {
        session = db.getFlow1SessionByEmail(targetEmail);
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
            errorTracker.logError('CheckoutBrowser', '没有找到有 token 但无 checkout 的账号');
            db.close();
            process.exit(1);
        }
        session = all[0];
    }

    const { session_id, email, access_token, user_name, expires_at } = session;

    if (!access_token) {
        errorTracker.logError('CheckoutBrowser', '没有 access_token');
        db.close();
        process.exit(1);
    }

    if (expires_at && new Date(expires_at) < new Date()) {
        errorTracker.logError('CheckoutBrowser', `Token 已过期: ${expires_at}`);
        db.close();
        process.exit(1);
    }

    errorTracker.logInfo('CheckoutBrowser', `目标: ${email}`);
    errorTracker.logInfo('CheckoutBrowser', `Token 长度: ${access_token.length}`);

    // Step 7: 通过浏览器请求创建 Checkout
    errorTracker.logInfo('Step7', '[Step 7] 通过浏览器创建 Checkout...');

    let browserRef = null;
    let checkoutData = null;

    try {
        // 用白名单模式打开浏览器
        browserRef = await driver.openWhitelist('us', {
            startUrl: 'https://chatgpt.com'
        });

        const page = browserRef.page;
        await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 30000 });
        await sleep(3000);

        // 打印当前 cookies
        const cookies = await page.context().cookies('https://chatgpt.com');
        const cookieNames = cookies.map(c => c.name).join(', ');
        errorTracker.logInfo('Step7', `浏览器 cookies (${cookies.length}): ${cookieNames}`);

        // 检查是否已登录（cookies 中是否有 auth 相关 cookie）
        const authCookie = cookies.find(c => c.name === '__Host-next-auth.csrf-token' || c.name === 'auth_token');
        if (!authCookie) {
            errorTracker.logWarn('Step7', '未检测到登录 cookie，可能需要重新登录');
        }

        // 通过浏览器上下文发请求
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                errorTracker.logInfo('Checkout', `请求中 (${attempt}/3)...`);

                const resp = await page.request.post('https://chatgpt.com/backend-api/payments/checkout', {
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
                        'Referer': 'https://chatgpt.com/'
                    }
                });

                const status = resp.status();
                const body = await resp.text();

                if (status === 200) {
                    const data = JSON.parse(body);
                    errorTracker.logInfo('Checkout', `HTTP ${status} - 创建成功!`);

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

                errorTracker.logWarn('Checkout', `HTTP ${status}: ${body.slice(0, 200)}`);

                if (status === 401 || status === 403) {
                    errorTracker.logError('Checkout', 'Token 无效 (HTTP ' + status + ')');
                    break;
                }
            } catch (e) {
                errorTracker.logWarn('Checkout', `尝试 ${attempt}/3 失败: ${e.message}`);
            }

            if (attempt < 3) {
                await sleep(attempt * 3000);
            }
        }

    } catch (e) {
        errorTracker.logError('CheckoutBrowser', `浏览器模式失败: ${e.message}`);
    } finally {
        if (browserRef) {
            try { await driver.close(browserRef.windowId); } catch (_) {}
        }
    }

    if (!checkoutData) {
        errorTracker.logError('Step7', 'Checkout 创建失败');
        db.close();
        process.exit(1);
    }

    // Step 8: 持久化
    errorTracker.logInfo('Step8', '[Step 8] 持久化数据...');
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

    errorTracker.logInfo('Result', '='.repeat(60));
    errorTracker.logInfo('Result', '  ✅ 长链接获取成功!');
    errorTracker.logInfo('Result', `  邮箱: ${email}`);
    errorTracker.logInfo('Result', `  CS ID: ${checkoutData.checkout_session_id}`);
    errorTracker.logInfo('Result', `  UI Mode: ${checkoutData.ui_mode}`);
    errorTracker.logInfo('Result', `  Processor: ${checkoutData.processor_entity}`);
    errorTracker.logInfo('Result', `  Status: ${checkoutData.payment_status}`);
    errorTracker.logInfo('Result', `  PayPal URL:`);
    errorTracker.logInfo('Result', `  ${checkoutData.url}`);
    errorTracker.logInfo('Result', '='.repeat(60));

    db.close();
}

if (require.main === module) {
    main().catch(e => {
        console.error('Fatal error:', e.message);
        try { db.close(); } catch (_) {}
        process.exit(1);
    });
}

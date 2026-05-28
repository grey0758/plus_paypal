/**
 * 使用 dulcespica32153@outlook.com 已有 token 从 access_tokens 表获取长链接
 * 流程：
 * 1. 从 access_tokens 表读取 access_token 和 refresh_token
 * 2. 通过 BitBrowser 打开浏览器（JP 白名单）
 * 3. 从浏览器内 fetchSession 获取最新 token
 * 4. 用 page.request.post + Authorization header 发送 checkout 请求
 */

require('dotenv').config();

const db = require('./src/core/db');
const driver = require('./src/browser/driver');
const errorTracker = require('./src/core/error-tracker');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
    const email = 'dulcespica32153@outlook.com';

    // 1. 从 flow1_sessions 表读取
    const tokenRow = db.queryOne('SELECT * FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 1', [email]);
    if (!tokenRow) {
        console.error('未找到 flow1_sessions 表数据');
        process.exit(1);
    }

    console.log('=== flow1_sessions 数据 ===');
    console.log('access_token 长度:', (tokenRow.access_token || '').length);
    console.log('refresh_token 长度:', (tokenRow.session_token || '').length);
    console.log('expires_at:', tokenRow.expires_at);
    console.log('chatgpt_account_id:', tokenRow.chatgpt_account_id);
    console.log('plan_type:', tokenRow.plan_type);
    console.log('chatgpt_user_id:', tokenRow.chatgpt_user_id);

    // 解析 user_data 获取 accessToken 和 sessionToken
    let userData = null;
    try {
        userData = JSON.parse(tokenRow.user_data || '{}');
    } catch (e) {
        console.error('user_data 解析失败:', e.message);
        process.exit(1);
    }

    const accessToken = userData.accessToken || tokenRow.access_token;
    const sessionToken = userData.sessionToken || tokenRow.refresh_token;
    console.log('\n=== 解析后 token ===');
    console.log('accessToken 长度:', (accessToken || '').length);
    console.log('sessionToken 长度:', (sessionToken || '').length);

    let browserRef = null;

    try {
        // 2. 打开 BitBrowser JP 窗口
        errorTracker.logInfo('Step7', '[Step 7] 打开 BitBrowser JP 窗口...');
        browserRef = await driver.openWhitelist('jp', {
            startUrl: 'https://chatgpt.com'
        });

        const page = browserRef.page;
        errorTracker.logInfo('Step7', `窗口已打开: id=${browserRef.windowId}, proxy=${browserRef.proxy || '(无)'}`);

        await sleep(5000);

        // 3. 检查 cookies
        const cookies = await page.context().cookies('https://chatgpt.com');
        const authCookies = cookies.filter(c => c.name.includes('auth') || c.name.includes('session') || c.name.includes('csrf'));
        errorTracker.logInfo('Step7', `Cookies: ${cookies.length} 个, 认证: ${authCookies.length} 个`);

        // 4. 导航到 chatgpt.com
        errorTracker.logInfo('Step7', '导航到 chatgpt.com...');
        await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(3000);

        const url = page.url();
        if (url.includes('auth/login')) {
            errorTracker.logError('Step7', '未登录!');
            process.exit(1);
        }
        errorTracker.logInfo('Step7', `已登录: ${url}`);

        // 5. 从浏览器内 fetchSession 获取最新 token（与成功流程一致）
        errorTracker.logInfo('Session', '从浏览器内获取最新 session...');

        const sessionResult = await page.evaluate(async () => {
            try {
                const resp = await fetch('https://chatgpt.com/api/auth/session', {
                    credentials: 'include'
                });
                const text = await resp.text();
                return { status: resp.status, body: text };
            } catch (e) {
                return { status: 0, body: e.message };
            }
        });

        if (sessionResult.status === 200) {
            const sessionData = JSON.parse(sessionResult.body);
            errorTracker.logInfo('Session', `获取成功! user: ${sessionData.user?.email}, plan: ${sessionData.account?.planType}`);
            errorTracker.logInfo('Session', `accessToken 长度: ${(sessionData.accessToken || '').length}`);
            errorTracker.logInfo('Session', `sessionToken 长度: ${(sessionData.sessionToken || '').length}`);
        } else {
            errorTracker.logWarn('Session', `HTTP ${sessionResult.status}: ${sessionResult.body.slice(0, 200)}`);
        }

        // 6. 创建 Checkout Session（使用 page.request.post，与 gpt-paypal/index.js 成功流程一致）
        errorTracker.logInfo('Checkout', '创建 Checkout Session...');

        // 使用 accessToken（优先用 session 获取的，其次用 access_tokens 表的）
        const tokenToUse = sessionResult.status === 200 && JSON.parse(sessionResult.body).accessToken
            ? JSON.parse(sessionResult.body).accessToken
            : accessToken;

        errorTracker.logInfo('Checkout', `使用 token 长度: ${(tokenToUse || '').length}`);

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

                const resp = await page.request.post('https://chatgpt.com/backend-api/payments/checkout', {
                    data: checkoutPayload,
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'Origin': 'https://chatgpt.com',
                        'Referer': 'https://chatgpt.com/',
                        'Authorization': `Bearer ${tokenToUse}`
                    }
                });

                const status = resp.status();
                const body = await resp.text();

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
                        errorTracker.logWarn('Checkout', '模式: 短链接');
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

                if (status === 401 || status === 403) {
                    errorTracker.logError('Checkout', `Token 无效 (HTTP ${status})`);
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
            process.exit(1);
        }

        // 7. 持久化
        errorTracker.logInfo('Result', '='.repeat(60));
        errorTracker.logInfo('Result', '  ✅ 长链接获取成功!');
        errorTracker.logInfo('Result', `  邮箱: ${email}`);
        errorTracker.logInfo('Result', `  CS ID: ${checkoutData.checkout_session_id}`);
        errorTracker.logInfo('Result', `  UI Mode: ${checkoutData.ui_mode}`);
        errorTracker.logInfo('Result', `  Processor: ${checkoutData.processor_entity}`);
        errorTracker.logInfo('Result', `  PayPal URL:`);
        errorTracker.logInfo('Result', `  ${checkoutData.url}`);
        errorTracker.logInfo('Result', '='.repeat(60));

    } catch (e) {
        errorTracker.logError('Checkout', `失败: ${e.message}`);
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

/**
 * 使用已有 token 的账号直接获取 PayPal 长链接
 * - 依赖浏览器 cookies 自动携带认证（不带 Authorization header）
 * - 使用 page.request.post（Playwright 浏览器上下文请求）
 */
require('dotenv').config();

const Database = require('better-sqlite3');
const path = require('path');
const dbPath = path.join(__dirname, 'data', 'plus_paypal.db');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
    const email = process.argv[2] || 'anibalhicklepvzqt@outlook.com';

    const db = new Database(dbPath, { readonly: true });
    const row = db.prepare('SELECT * FROM flow1_sessions WHERE email = ? AND length(access_token) > 100 ORDER BY created_at DESC LIMIT 1').get(email);
    db.close();

    if (!row) {
        console.error(`未找到 ${email} 的有效 session`);
        process.exit(1);
    }

    const accessToken = row.access_token;
    console.log('邮箱:', row.email);
    console.log('access_token:', accessToken.length, 'chars');
    console.log('expires:', row.expires_at);
    console.log('status:', row.status, '| step:', row.step);

    const driver = require('./src/browser/driver');
    const errorTracker = require('./src/core/error-tracker');

    let browserRef = null;
    try {
        errorTracker.logInfo('Step7', '[Step 7] 打开 BitBrowser JP 窗口...');
        browserRef = await driver.openWhitelist('jp', {
            startUrl: 'https://chatgpt.com'
        });

        const page = browserRef.page;
        errorTracker.logInfo('Step7', `窗口已打开: id=${browserRef.windowId}, proxy=${browserRef.proxy}`);

        // 等待页面加载
        await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
        await sleep(6000);

        // 查看当前 cookies
        const cookies = await page.context().cookies('https://chatgpt.com');
        const authCookies = cookies.filter(c => c.name.includes('auth') || c.name.includes('session') || c.name.includes('csrf'));
        console.log(`Cookies: ${cookies.length} 个, 认证: ${authCookies.length} 个`);
        authCookies.forEach(c => console.log(`  - ${c.name}: ${c.value.slice(0, 20)}...`));

        // 导航到 chatgpt.com
        errorTracker.logInfo('Step7', '导航到 chatgpt.com...');
        await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(5000);

        const url = page.url();
        if (url.includes('auth/login')) {
            errorTracker.logError('Step7', '未登录');
            process.exit(1);
        }
        errorTracker.logInfo('Step7', `已登录: ${url}`);

        // 先从浏览器内获取最新 session（和成功流程一致）
        errorTracker.logInfo('Session', '从浏览器获取实时 session...');
        const sessionResult = await page.evaluate(async () => {
            const resp = await fetch('https://chatgpt.com/api/auth/session', { credentials: 'include' });
            return { status: resp.status, body: await resp.text() };
        });

        let liveAccessToken = null;
        if (sessionResult.status === 200) {
            const sessionData = JSON.parse(sessionResult.body);
            if (sessionData.accessToken) {
                liveAccessToken = sessionData.accessToken;
                errorTracker.logInfo('Session', `实时 accessToken 长度: ${liveAccessToken.length}`);
            }
        } else {
            errorTracker.logWarn('Session', `获取失败 HTTP ${sessionResult.status}`);
        }

        // 使用实时 token（优先），没有则用数据库 token
        const tokenToUse = liveAccessToken || accessToken;
        console.log(`\n使用 token 长度: ${tokenToUse.length}`);

        // 发送 checkout（和 gpt-paypal/index.js 成功流程完全一致）
        errorTracker.logInfo('Checkout', '发送 checkout 请求...');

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
                'Referer': 'https://chatgpt.com/',
                'Authorization': `Bearer ${tokenToUse}`
            }
        });

        const status = resp.status();
        const body = await resp.text();
        console.log(`\nHTTP ${status}`);

        if (status === 200) {
            const data = JSON.parse(body);
            errorTracker.logInfo('Checkout', '✅ 创建成功!');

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

            console.log('\n========================================');
            console.log('  ✅ 长链接获取成功!');
            console.log(`  邮箱: ${email}`);
            console.log(`  CS ID: ${data.checkout_session_id}`);
            console.log(`  UI Mode: ${data.checkout_ui_mode}`);
            console.log(`  Processor: ${data.processor_entity}`);
            console.log(`  PayPal URL:`);
            console.log(`  ${paypalUrl}`);
            console.log('========================================');
        } else {
            console.log('响应:', body.slice(0, 500));
        }

    } catch (e) {
        errorTracker.logError('Checkout', `失败: ${e.message}`);
        console.error(e.stack);
    } finally {
        if (browserRef) {
            try { await driver.close(browserRef.windowId); } catch (_) {}
        }
    }
}

if (require.main === module) {
    main().catch(e => {
        console.error('Fatal:', e.message);
        process.exit(1);
    });
}

/**
 * 为 kanyealejandre87685@outlook.com 获取 PayPal 长链接
 * 方案：创建新隔离窗口（换新代理），注入 session_token，发 checkout
 */
require('dotenv').config();

const Database = require('better-sqlite3');
const path = require('path');
const dbPath = path.join(__dirname, 'data', 'plus_paypal.db');

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function main() {
    const email = 'kanyealejandre87685@outlook.com';

    const db = new Database(dbPath, { readonly: true });
    const row = db.prepare('SELECT * FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 1').get(email);
    db.close();

    if (!row) {
        console.error('未找到账号数据');
        process.exit(1);
    }

    console.log('邮箱:', row.email);
    console.log('session_token:', (row.session_token || '').length, 'chars');
    console.log('access_token:', (row.access_token || '').length, 'chars');

    const sessionToken = row.session_token;
    const accessToken = row.access_token;

    const driver = require('./src/browser/driver');

    let browserRef = null;
    try {
        // 使用 PROGRAMMATIC 模式创建新窗口（每次新代理，避免限流）
        console.log('\n打开新窗口（自动代理）...');
        browserRef = await driver.open({
            region: 'US',
            scope: 'openai',
            startUrl: 'https://chatgpt.com',
            remark: 'checkout'
        });

        const page = browserRef.page;
        console.log(`窗口已打开: id=${browserRef.windowId}, proxy=${browserRef.proxy}`);

        // 等待页面加载
        await page.waitForLoadState('domcontentloaded', { timeout: 30000 }).catch(() => {});
        await sleep(5000);

        // 注入 session_token
        console.log('注入 session_token cookie...');
        try {
            await page.evaluate((token) => {
                document.cookie = `session_token=${token}; path=/; secure; sameSite=Lax`;
            }, sessionToken);
            console.log('✅ Cookie 注入成功');
        } catch (e) {
            console.error('Cookie 注入失败:', e.message);
            process.exit(1);
        }

        // 验证
        const cookies = await page.context().cookies('https://chatgpt.com');
        const authCookies = cookies.filter(c => c.name.includes('session') || c.name.includes('auth'));
        console.log(`Cookies: ${cookies.length} 个, 认证: ${authCookies.length} 个`);

        // 导航到 chatgpt.com
        console.log('导航到 chatgpt.com...');
        await page.goto('https://chatgpt.com', { waitUntil: 'domcontentloaded', timeout: 60000 });
        await sleep(5000);

        const url = page.url();
        console.log('URL:', url);

        if (url.includes('auth/login')) {
            console.error('未登录');
            process.exit(1);
        }
        console.log('✅ 已登录');

        // 从浏览器获取实时 session
        console.log('获取实时 session...');
        const sessionResult = await page.evaluate(async () => {
            try {
                const resp = await fetch('https://chatgpt.com/api/auth/session', { credentials: 'include' });
                return { status: resp.status, body: await resp.text() };
            } catch (e) {
                return { status: 0, body: e.message };
            }
        });

        let liveAccessToken = null;
        if (sessionResult.status === 200) {
            const sd = JSON.parse(sessionResult.body);
            if (sd.accessToken) {
                liveAccessToken = sd.accessToken;
                console.log(`✅ 实时 accessToken: ${liveAccessToken.length} chars`);
                console.log(`   用户: ${sd.user?.email}, plan: ${sd.account?.planType}`);
            }
        } else {
            console.log(`fetchSession HTTP ${sessionResult.status}`);
        }

        // 发 checkout（页面内 fetch）
        console.log('\n发送 checkout 请求...');
        const payload = {
            entry_point: 'all_plans_pricing_modal',
            plan_name: 'chatgptplusplan',
            billing_details: { country: 'US', currency: 'USD' },
            promo_campaign: { promo_campaign_id: 'plus-1-month-free', is_coupon_from_query_param: false },
            check_card_proxy: true
        };

        const result = await page.evaluate(async (p) => {
            try {
                const resp = await fetch('https://chatgpt.com/backend-api/payments/checkout', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                    body: JSON.stringify(p),
                    credentials: 'include'
                });
                return { status: resp.status, body: await resp.text() };
            } catch (e) {
                return { status: 0, body: e.message };
            }
        }, payload);

        console.log(`\nHTTP ${result.status}`);

        if (result.status === 200) {
            const data = JSON.parse(result.body);

            let paypalUrl = '';
            if (data.url?.includes('#')) {
                paypalUrl = data.url;
                console.log('模式: Hosted (PayPal 长链接)');
            } else if (data.client_secret) {
                const marker = `${data.checkout_session_id}_secret_`;
                const idx = data.client_secret.indexOf(marker);
                if (idx >= 0) {
                    const frag = data.client_secret.slice(idx + marker.length);
                    if (frag) {
                        paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}#${frag}`;
                        console.log('模式: 从 client_secret 构造长链接');
                    }
                }
            }
            if (!paypalUrl) {
                paypalUrl = data.url || `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
                console.log('模式: 短链接');
            }

            console.log('\n========================================');
            console.log('  长链接获取成功!');
            console.log(`  邮箱: ${email}`);
            console.log(`  CS ID: ${data.checkout_session_id}`);
            console.log(`  UI Mode: ${data.checkout_ui_mode}`);
            console.log(`  Processor: ${data.processor_entity}`);
            console.log(`  PayPal URL:`);
            console.log(`  ${paypalUrl}`);
            console.log('========================================');
        } else {
            console.log('响应:', result.body.slice(0, 500));
        }

    } catch (e) {
        console.error('失败:', e.message);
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

/**
 * Step 7 + Step 8 脚本
 *
 * 跳过 Step 1-5，直接从数据库读取已有 token，
 * 执行 Step 7（创建 Checkout Session）和 Step 8（持久化）。
 *
 * 使用方式:
 *   node run-checkout-only.js                    # 自动找第一个有 token 无 checkout 的账号
 *   node run-checkout-only.js <email>           # 指定邮箱
 */

require('dotenv').config();

const db = require('./src/core/db');
const errorTracker = require('./src/core/error-tracker');

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

async function main() {
    const targetEmail = process.argv[2];

    errorTracker.logInfo('CheckoutOnly', '='.repeat(60));
    errorTracker.logInfo('CheckoutOnly', '  Step 7 + Step 8 脚本');
    errorTracker.logInfo('CheckoutOnly', '  从数据库读取 token，直接创建 Checkout');
    errorTracker.logInfo('CheckoutOnly', '='.repeat(60));

    // 找到目标账号
    let session;
    if (targetEmail) {
        session = db.getFlow1SessionByEmail(targetEmail);
        if (!session) {
            errorTracker.logError('CheckoutOnly', `未找到邮箱 ${targetEmail} 的 session`);
            db.close();
            process.exit(1);
        }
    } else {
        // 自动找第一个：有 token 但无 checkout 的账号
        const all = db.query(`
            SELECT * FROM flow1_sessions
            WHERE access_token IS NOT NULL
              AND access_token != ''
              AND (checkout_session_id IS NULL OR checkout_session_id = '')
            ORDER BY created_at ASC
            LIMIT 1
        `);
        if (all.length === 0) {
            errorTracker.logError('CheckoutOnly', '没有找到有 token 但无 checkout 的账号');
            db.close();
            process.exit(1);
        }
        session = all[0];
    }

    const { session_id, email, access_token, user_name, user_email, chatgpt_plan_type, expires_at } = session;

    errorTracker.logInfo('CheckoutOnly', `目标邮箱: ${email}`);
    errorTracker.logInfo('CheckoutOnly', `Session ID: ${session_id}`);
    errorTracker.logInfo('CheckoutOnly', `Token 长度: ${(access_token || '').length}`);
    errorTracker.logInfo('CheckoutOnly', `用户: ${user_name || user_email}`);
    errorTracker.logInfo('CheckoutOnly', `Plan: ${chatgpt_plan_type}`);
    errorTracker.logInfo('CheckoutOnly', `Token 过期: ${expires_at}`);

    if (!access_token) {
        errorTracker.logError('CheckoutOnly', '该账号没有 access_token，无法创建 Checkout');
        db.close();
        process.exit(1);
    }

    // 检查 token 是否过期
    if (expires_at) {
        const expireDate = new Date(expires_at);
        if (expireDate < new Date()) {
            errorTracker.logError('CheckoutOnly', `Token 已过期: ${expires_at}`);
            errorTracker.logError('CheckoutOnly', '需要重新登录获取新 token');
            db.close();
            process.exit(1);
        }
        const remaining = Math.round((expireDate - new Date()) / 1000 / 60);
        errorTracker.logInfo('CheckoutOnly', `Token 剩余有效期: ~${remaining} 分钟`);
    }

    // ==================== Step 7: 创建 Checkout Session ====================
    errorTracker.logInfo('CheckoutOnly', '='.repeat(60));
    errorTracker.logInfo('Step7', '[Step 7] 创建 Checkout Session...');

    // 使用 axios 直接发请求，不需要浏览器
    const axios = require('axios');

    async function createCheckout(accessToken) {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                errorTracker.logInfo('Checkout', `请求中 (${attempt}/3)...`);

                const resp = await axios.post(
                    'https://chatgpt.com/backend-api/payments/checkout',
                    {
                        entry_point: 'all_plans_pricing_modal',
                        plan_name: 'chatgptplusplan',
                        billing_details: { country: 'US', currency: 'USD' },
                        promo_campaign: {
                            promo_campaign_id: 'plus-1-month-free',
                            is_coupon_from_query_param: false
                        },
                        check_card_proxy: true
                    },
                    {
                        headers: {
                            'Content-Type': 'application/json',
                            'Accept': 'application/json',
                            'Origin': 'https://chatgpt.com',
                            'Referer': 'https://chatgpt.com/',
                            'Authorization': `Bearer ${accessToken}`
                        },
                        timeout: 30000
                    }
                );

                if (resp.status === 200) {
                    const data = resp.data;
                    errorTracker.logInfo('Checkout', `HTTP ${resp.status} - 创建成功!`);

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
                        errorTracker.logWarn('Checkout', `模式: 短链接 (${paypalUrl.slice(0, 60)}...)`);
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

                errorTracker.logWarn('Checkout', `HTTP ${resp.status}`);
            } catch (e) {
                const status = e.response?.status;
                const body = e.response?.data ? JSON.stringify(e.response.data).slice(0, 200) : e.message;
                errorTracker.logWarn('Checkout', `尝试 ${attempt}/3 失败: HTTP ${status || '网络'} - ${body}`);

                if (status === 401 || status === 403) {
                    errorTracker.logError('CheckoutOnly', `Token 无效 (HTTP ${status})，需要重新登录获取新 token`);
                    return null;
                }
            }

            if (attempt < 3) {
                const wait = attempt * 3000;
                errorTracker.logInfo('Checkout', `等待 ${wait / 1000}s 后重试...`);
                await sleep(wait);
            }
        }
        return null;
    }

    const checkoutData = await createCheckout(access_token);

    if (!checkoutData) {
        errorTracker.logError('Step7', 'Checkout 创建失败');
        db.close();
        process.exit(1);
    }

    // ==================== Step 8: 持久化 ====================
    errorTracker.logInfo('Step8', '[Step 8] 持久化数据到数据库...');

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

    errorTracker.logInfo('Step8', 'Checkout 数据已保存到 flow1_sessions');

    // ==================== 输出结果 ====================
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

    db.close();
}

if (require.main === module) {
    main().catch(e => {
        console.error('Fatal error:', e.message);
        console.error(e.stack);
        try { db.close(); } catch (_) {}
        process.exit(1);
    });
}

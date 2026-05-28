/**
 * 统一流程编排器 - Orchestrator
 *
 * 整合所有流程，统一错误处理，统一日志，统一路径
 *
 * 使用方式:
 *   node orchestrator.js              # 运行所有待处理账号
 *   node orchestrator.js <email>     # 运行指定账号
 *   node orchestrator.js list        # 列出所有窗口状态
 *   node orchestrator.js status      # 列出所有会话状态
 *   node orchestrator.js fix <sessionId>   # 修复失败的会话
 *
 * 流程:
 *   1. 从 pool_emails 获取可用账号
 *   2. 使用 browser-driver 打开浏览器
 *   3. 执行统一登录流程（error-tracker 全程监控）
 *   4. 报错时错误保持，Agent 可接入修复
 *   5. 成功后数据持久化到 SQLite
 */

require('dotenv').config();

const db = require('./src/core/db');
const driver = require('./src/browser/driver');
const errorTracker = require('./src/core/error-tracker');
const wremail = require('./src/services/wremail');
const { BROWSER_MODE } = require('./src/browser/driver');
const signup = require('./src/browser/signup-automation');

// 使用新模块中的工具函数
const { sleep: _sleep, humanPause } = signup;
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function randomDelay(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
}

// ==================== 页面状态检测（使用 signup-automation 模块） ====================

// 使用新模块的页面检测函数
const isLoggedIn = (page) => signup.isLikelyLoggedInChatgptHome(page);
const isAboutYouPage = (page) => signup.isAboutYouPage(page);
const isEmailVerificationPage = (page) => signup.isVerificationPage(page);
const isOtpIncorrect = (page) => signup.isVerificationCodeIncorrect(page);

// ==================== 页面操作（使用 signup-automation 模块） ====================

// 包装函数：使用 signup-automation 模块的 GuJumpgate 逻辑
async function fillAboutYou(page) {
    const year = Math.floor(Math.random() * 20) + 1980;
    const month = Math.floor(Math.random() * 12) + 1;
    const day = Math.floor(Math.random() * 28) + 1;
    const firstName = 'Alex';
    const lastName = 'Morgan';

    const logFn = (msg) => errorTracker.logInfo('AboutYou', msg);
    await signup.fillNameAndBirthday(page, firstName, lastName, year, month, day, { logFn });
}

async function waitForEmailInput(page, timeout = 60000) {
    const logFn = (msg) => errorTracker.logInfo('EmailWait', msg);
    const result = await signup.ensureSignupEntryReady(page, { timeout, autoOpenEntry: true, logFn });

    if (result.state === 'email_entry') {
        return 'email_entry'; // 邮箱输入框已就绪
    }
    if (result.state === 'logged_in') {
        return null; // 已登录
    }
    if (result.state === 'password_page') {
        return 'password_page'; // 已在密码页
    }
    return null; // 超时或未知状态
}

async function waitForOtpInput(page, timeout = 60000) {
    const logFn = (msg) => errorTracker.logInfo('OTP', msg);
    const result = await signup.waitForOtpInput(page, { timeout, logFn });

    if (!result) return null;
    if (result.type === 'already_logged_in') return null;
    if (result.type === 'profile_page') return 'profile_page';
    return 'verification_page'; // 验证码输入框已就绪
}

// ==================== Session 获取 ====================

async function fetchSession(page) {
    // CDP fetch 优先
    try {
        const data = await page.evaluate(async () => {
            try {
                const resp = await fetch('/api/auth/session');
                if (resp.ok) return await resp.json();
            } catch (_) {}
            return null;
        });
        if (data?.user) {
            errorTracker.logInfo('Session', 'CDP fetch 成功');
            return data;
        }
    } catch (_) {}

    // 备用：Axios + cookies
    const axios = require('axios');
    try {
        const resp = await axios.get('https://chatgpt.com/api/auth/session', {
            headers: {
                'Accept': 'application/json',
                'Origin': 'https://chatgpt.com',
                'Referer': 'https://chatgpt.com/'
            },
            withCredentials: true,
            timeout: 15000
        });
        if (resp.data?.user) {
            errorTracker.logInfo('Session', '备用方式成功');
            return resp.data;
        }
    } catch (e) {
        errorTracker.logWarn('Session', `备用方式: ${e.message}`);
    }
    return null;
}

// ==================== Checkout 生成 ====================

async function createCheckout(page, accessToken) {
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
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
                    'Authorization': `Bearer ${accessToken}`
                }
            });
            if (resp.status() === 200) {
                const data = await resp.json();
                let paypalUrl = '';
                if (data.url?.includes('#')) {
                    paypalUrl = data.url;
                } else if (data.client_secret) {
                    const marker = `${data.checkout_session_id}_secret_`;
                    const idx = data.client_secret.indexOf(marker);
                    if (idx >= 0) {
                        const frag = data.client_secret.slice(idx + marker.length);
                        if (frag) paypalUrl = `https://pay.openai.com/c/pay/${data.checkout_session_id}#${frag}`;
                    }
                }
                if (!paypalUrl) paypalUrl = data.url || `https://chatgpt.com/checkout/${data.processor_entity}/${data.checkout_session_id}`;
                return {
                    checkout_session_id: data.checkout_session_id,
                    url: paypalUrl,
                    ui_mode: data.checkout_ui_mode,
                    processor_entity: data.processor_entity,
                    payment_status: data.payment_status
                };
            }
        } catch (e) {
            errorTracker.logWarn('Checkout', `尝试 ${attempt}/3: ${e.message}`);
        }
        if (attempt < 3) await sleep(attempt * 3000);
    }
    return null;
}

// ==================== 单账号主流程 ====================

async function runOne(email, emailCreds) {
    const sessionId = `orch-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    errorTracker.setLogPrefix(`orch-${sessionId.slice(-8)}`);

    errorTracker.logInfo('Orch', '='.repeat(60));
    errorTracker.logInfo('Orch', `开始流程`);
    errorTracker.logInfo('Orch', `邮箱: ${email}`);
    errorTracker.logInfo('Orch', `会话ID: ${sessionId}`);
    errorTracker.logInfo('Orch', '='.repeat(60));

    let browserRef = null;
    let page = null;

    try {
        // Step 0: 创建会话记录
        const existing = db.getFlow1SessionByEmail(email);
        const realSessionId = existing?.session_id || sessionId;
        if (existing) {
            db.updateFlow1Session(existing.session_id, {
                status: 'in_progress',
                step: 'init',
                clientId: emailCreds.clientId,
                refreshToken: emailCreds.refreshToken
            });
        } else {
            db.createFlow1Session(email, realSessionId, {
                browserProvider: 'browser-driver',
                clientId: emailCreds.clientId,
                refreshToken: emailCreds.refreshToken
            });
        }
        db.saveFlow1StepLog(realSessionId, 'init', 0, 'completed', '会话已创建');

        // Step 1: 打开浏览器（白名单模式：只使用预定义窗口，代理由 BitBrowser 预绑定）
        db.saveFlow1StepLog(realSessionId, 'open_browser', 1, 'running', '正在打开浏览器...');
        browserRef = await driver.openWhitelist('us', {
            startUrl: 'https://chatgpt.com/auth/login'
        });
        page = browserRef.page;

        await db.updateFlow1Session(realSessionId, {
            step: 'open_browser',
            windowId: browserRef.windowId,
            incrementLoginAttempts: true
        });
        db.saveFlow1StepLog(realSessionId, 'open_browser', 'completed',
            `浏览器已打开，窗口ID: ${browserRef.windowId}`);
        errorTracker.logInfo('Step', `[Step 1] 浏览器已打开，窗口ID: ${browserRef.windowId}, 代理: ${browserRef.proxy || '(无)'}`);

        // Step 2: 导航到登录页
        db.saveFlow1StepLog(realSessionId, 'navigate', 2, 'running');
        for (let navTry = 1; navTry <= 3; navTry++) {
            try {
                await page.goto('https://chatgpt.com/auth/login', { waitUntil: 'domcontentloaded', timeout: 120000 });
                if (!page.url().startsWith('chrome-error')) break;
            } catch (e) {
                const isBrowserClosed = /Target (page|context|browser).*(closed|disconnected)|Target closed/i.test(e.message);
                if (isBrowserClosed) {
                    errorTracker.logWarn('Step2', `浏览器已关闭，尝试重新打开...`);
                    try { browserRef.browser.close(); } catch (_) {}
                    browserRef = await driver.openWhitelist('us', { startUrl: 'https://chatgpt.com/auth/login' });
                    page = browserRef.page;
                    await sleep(randomDelay(2000, 4000));
                    continue;
                }
                if (navTry >= 3) throw e;
                await sleep(3000);
            }
        }
        await sleep(randomDelay(2000, 4000));
        db.saveFlow1StepLog(realSessionId, 'navigate', 'completed');

        // Step 3: 输入邮箱
        db.saveFlow1StepLog(realSessionId, 'input_email', 3, 'running');
        let emailSubmitOk = false;
        let emailRetryCount = 0;
        const maxEmailRetries = 5;

        while (!emailSubmitOk && emailRetryCount < maxEmailRetries) {
            if (await isLoggedIn(page)) {
                errorTracker.logInfo('Email', '已登录，跳过');
                emailSubmitOk = true;
                break;
            }

            // 调试截图：观察页面实际状态
            const debugPrefix = `email-retry-${emailRetryCount + 1}`;
            await page.screenshot({ path: `${errorTracker.SNAPSHOTS_ERROR_DIR}/${debugPrefix}_${Date.now()}.png` }).catch(() => {});

            const emailSel = await waitForEmailInput(page);
            if (emailSel === 'blocked') {
                throw errorTracker.LoginError('检测到严重阻塞页面（Captcha/封禁），跳过此账号', 'NAVIGATE_PAGE_BLOCKED', 'input_email');
            }
            if (await isLoggedIn(page)) {
                errorTracker.logInfo('Email', '已登录，跳过');
                emailSubmitOk = true;
                break;
            }
            if (emailSel) {
                errorTracker.logInfo('Email', `输入邮箱 (重试 ${emailRetryCount + 1}/${maxEmailRetries}) URL=${page.url()}`);

                // 首次失败后刷新页面再重新填写，防止页面状态残留
                if (emailRetryCount > 0) {
                    errorTracker.logInfo('Email', `刷新页面重新输入...`);
                    let navOk = false;
                    for (let navTry = 1; navTry <= 2; navTry++) {
                        try {
                            await page.goto('https://chatgpt.com/auth/login', { waitUntil: 'domcontentloaded', timeout: 120000 });
                            navOk = true;
                            break;
                        } catch (e) {
                            const isBrowserClosed = /Target (page|context|browser).*(closed|disconnected)|Target closed/i.test(e.message);
                            if (isBrowserClosed) {
                                errorTracker.logWarn('Email', `浏览器在刷新时关闭，重新打开...`);
                                try { browserRef.browser.close(); } catch (_) {}
                                browserRef = await driver.openWhitelist('us', { startUrl: 'https://chatgpt.com/auth/login' });
                                page = browserRef.page;
                                await sleep(randomDelay(2000, 4000));
                                navOk = true;
                                break;
                            }
                            await sleep(3000);
                        }
                    }
                    if (!navOk) {
                        emailRetryCount++;
                        errorTracker.logWarn('Email', `刷新失败，跳过此次尝试`);
                        continue;
                    }
                    await sleep(randomDelay(2000, 4000));
                    // 重新等待邮箱输入框出现
                    const emailSelAfterRefresh = await waitForEmailInput(page);
                    if (!emailSelAfterRefresh) {
                        emailRetryCount++;
                        errorTracker.logWarn('Email', `刷新后未找到邮箱输入框，跳过此次尝试`);
                        continue;
                    }
                }

                // 使用 GuJumpgate 逻辑填写邮箱并点击继续
                await signup.fillSignupEmailAndContinue(page, email, {
                    logFn: (msg) => errorTracker.logInfo('Email', msg)
                });
                await sleep(randomDelay(1000, 2000));

                let waitCount = 60;
                while (waitCount > 0) {
                    const url = page.url();
                    if (url.includes('/email-verification') || url.includes('auth.openai.com/verify')) {
                        errorTracker.logInfo('Email', '已跳转到验证页面');
                        emailSubmitOk = true;
                        break;
                    }
                    const otpSel = await waitForOtpInput(page, 2000);
                    if (otpSel || await isLoggedIn(page)) {
                        emailSubmitOk = true;
                        break;
                    }
                    await sleep(1000);
                    waitCount--;
                }

                if (!emailSubmitOk) {
                    emailRetryCount++;
                    errorTracker.logWarn('Email', `60s 无响应，重试 (${emailRetryCount}/${maxEmailRetries})`);
                    await sleep(randomDelay(3000, 5000));
                }
            } else {
                throw new errorTracker.LoginError('未找到邮箱输入框', 'NAVIGATE_EMAIL_NOT_FOUND', 'input_email');
            }
        }

        if (!emailSubmitOk) {
            throw new errorTracker.LoginError(`邮箱提交后 ${maxEmailRetries} 次都未跳转到验证页面`, 'NAVIGATE_EMAIL_SUBMIT_FAILED', 'input_email');
        }
        db.saveFlow1StepLog(realSessionId, 'input_email', 'completed', '邮箱已输入');

        // Step 4: OTP 验证
        db.saveFlow1StepLog(realSessionId, 'otp', 4, 'running');
        let lastCode = '';
        let emailSwitchCount = 0;
        const maxEmailSwitches = 3;

        for (let attempt = 1; attempt <= 5; attempt++) {
            if (await isLoggedIn(page)) break;

            if (attempt > 1) {
                try {
                    const resend = page.locator('button[type="submit"][name="intent"][value="resend"]').first();
                    if (await resend.isVisible({ timeout: 2000 })) {
                        await resend.click({ force: true });
                        await sleep(2000);
                    }
                } catch (_) {}
            }

            errorTracker.logInfo('OTP', `获取验证码 (${attempt}/5)...`);
            let result;
            try {
                result = await wremail.getCode(email.toLowerCase(), emailCreds.clientId, emailCreds.refreshToken, (round) => {
                    if (round % 10 === 0) errorTracker.logInfo('OTP', `轮询 ${round}...`);
                });
            } catch (err) {
                const isTokenExpired = err.name === 'TokenExpiredError' || String(err.message).toLowerCase().includes('token');
                if (isTokenExpired) {
                    if (emailSwitchCount >= maxEmailSwitches) {
                        throw new errorTracker.LoginError('Token 连续失效超过上限', 'OTP_TOKEN_EXPIRED', 'otp');
                    }
                    emailSwitchCount++;
                    db.execute(`UPDATE pool_emails SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE email = ?`, [email.toLowerCase()]);
                    const nextEmail = db.getAvailableEmail();
                    if (!nextEmail) throw new errorTracker.LoginError('没有可用的邮箱账号了', 'DATA_EMAIL_NOT_FOUND', 'otp');
                    email = nextEmail.email;
                    emailCreds = { clientId: nextEmail.client_id || emailCreds.clientId, refreshToken: nextEmail.refresh_token || emailCreds.refreshToken };
                    db.lockEmail(email, realSessionId);
                    errorTracker.logInfo('OTP', `切换到新邮箱: ${email}`);
                    attempt = 0;
                    continue;
                }
                throw err;
            }

            if (!result) {
                if (attempt === 5) throw new errorTracker.LoginError('OTP 获取失败', 'OTP_NOT_RECEIVED', 'otp');
                await sleep(3000);
                continue;
            }

            const { code } = result;
            lastCode = code;

            const otpSel = await waitForOtpInput(page);
            if (!otpSel) {
                errorTracker.logWarn('OTP', '未找到输入框，等待...');
                await sleep(5000);
                continue;
            }

            errorTracker.logInfo('OTP', `提交: ${code}`);
            await signup.fillVerificationCode(page, code, {
                logFn: (msg) => errorTracker.logInfo('OTP', msg)
            });
            await sleep(randomDelay(2000, 4000));

            if (await isLoggedIn(page)) break;
            if (await isEmailVerificationPage(page)) {
                errorTracker.logInfo('OTP', '邮箱验证页面，等待...');
                let waitCount = 120;
                while (waitCount > 0 && await isEmailVerificationPage(page)) {
                    await sleep(1000);
                    waitCount--;
                }
                if (await isLoggedIn(page)) break;
            }
            if (await isAboutYouPage(page)) {
                errorTracker.logInfo('OTP', '跳转到注册页(about-you)，填写名字和年龄...');
                await fillAboutYou(page);
                await sleep(randomDelay(3000, 5000));
                if (await isLoggedIn(page)) break;
            }
            if (!(await isOtpIncorrect(page))) break;
            errorTracker.logWarn('OTP', '验证码错误，等待新码...');
        }
        db.saveFlow1StepLog(realSessionId, 'otp', 'completed');

        // Step 4.5: 处理注册页（名字+年龄）
        if (!(await isLoggedIn(page)) && await isAboutYouPage(page)) {
            db.saveFlow1StepLog(realSessionId, 'about_you', 4.5, 'running');
            errorTracker.logInfo('AboutYou', '填写注册信息...');
            await fillAboutYou(page);
            db.saveFlow1StepLog(realSessionId, 'about_you', 'completed');
        }

        // Step 5: 等待登录
        db.saveFlow1StepLog(realSessionId, 'wait_login', 5, 'running');
        let waitLogin = 60;
        while (waitLogin > 0 && !(await isLoggedIn(page))) {
            if (await isAboutYouPage(page)) {
                errorTracker.logInfo('WaitLogin', '检测到注册页，填写...');
                await fillAboutYou(page);
                await sleep(randomDelay(3000, 5000));
                if (await isLoggedIn(page)) break;
            }
            await sleep(1000);
            waitLogin--;
        }
        if (!(await isLoggedIn(page))) {
            throw new errorTracker.LoginError('登录超时', 'SESSION_LOGIN_TIMEOUT', 'wait_login');
        }
        await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
        await sleep(randomDelay(3000, 6000));
        errorTracker.logInfo('Step', `[Step 5] 已登录: ${page.url()}`);
        db.saveFlow1StepLog(realSessionId, 'wait_login', 'completed', page.url());

        // Step 6: 获取 Session
        const existingToken = db.getFlow1SessionByEmail(email)?.access_token;
        let sessionData = null;
        let accessToken = '';

        if (existingToken) {
            errorTracker.logInfo('Session', '复用数据库已有 token');
            accessToken = existingToken;
            const s = db.getFlow1SessionByEmail(email);
            sessionData = {
                accessToken: existingToken,
                sessionToken: s?.session_token || '',
                user: { id: s?.user_id, name: s?.user_name, email: s?.user_email || email },
                account: { id: s?.chatgpt_account_id, planType: s?.chatgpt_plan_type || 'plus' },
                expires: s?.expires_at
            };
        } else {
            db.saveFlow1StepLog(realSessionId, 'fetch_session', 6, 'running');
            sessionData = await fetchSession(page);
            if (!sessionData?.user) throw new errorTracker.LoginError('无法获取 session', 'API_SESSION_FAILED', 'fetch_session');
            accessToken = sessionData.accessToken || '';
        }

        const planType = sessionData.account?.planType || 'plus';
        const expiresAt = sessionData.expires || null;

        await db.updateFlow1Session(realSessionId, {
            status: 'session_ok',
            step: 'fetch_session',
            userId: sessionData.user?.id || '',
            userName: sessionData.user?.name || '',
            userEmail: sessionData.user?.email || email,
            chatgptAccountId: sessionData.account?.id || '',
            chatgptPlanType: planType,
            accessToken,
            sessionToken: sessionData.sessionToken || '',
            expiresAt,
            refreshTokenResponse: JSON.stringify(sessionData)
        });
        db.saveFlow1StepLog(realSessionId, 'fetch_session', 'completed', `Plan: ${planType}`);
        errorTracker.logInfo('Step', `[Step 6] Session 准备就绪, Plan: ${planType}`);

        // Step 7: 创建 Checkout
        db.saveFlow1StepLog(realSessionId, 'create_checkout', 7, 'running', '生成Checkout...');
        const checkoutData = await createCheckout(page, accessToken);
        const expiresCheckout = new Date(Date.now() + 30 * 60 * 1000).toISOString();

        if (checkoutData) {
            await db.updateFlow1Session(realSessionId, {
                status: 'pending_payment',
                step: 'create_checkout',
                checkoutSessionId: checkoutData.checkout_session_id,
                checkoutUrl: checkoutData.url,
                checkoutUiMode: checkoutData.ui_mode,
                checkoutProcessor: checkoutData.processor_entity,
                checkoutStatus: checkoutData.payment_status || 'pending',
                checkoutExpiresAt: expiresCheckout
            });
            db.saveFlow1StepLog(realSessionId, 'create_checkout', 'completed',
                `cs: ${checkoutData.checkout_session_id?.slice(-20)}`);
        } else {
            db.saveFlow1StepLog(realSessionId, 'create_checkout', 'failed', 'Checkout创建失败');
        }

        await db.completeFlow1Session(realSessionId, checkoutData);

        errorTracker.logInfo('Orch', '='.repeat(60));
        errorTracker.logInfo('Orch', '流程完成!');
        errorTracker.logInfo('Orch', `Plan: ${planType}`);
        if (checkoutData) {
            errorTracker.logInfo('Orch', `CS ID: ${checkoutData.checkout_session_id?.slice(-20)}`);
            errorTracker.logInfo('Orch', `URL: ${checkoutData.url?.slice(0, 60)}...`);
        }
        errorTracker.logInfo('Orch', `Expires: ${new Date(expiresCheckout).toLocaleString('zh-CN', { hour12: false })}`);
        errorTracker.logInfo('Orch', '='.repeat(60));

        return { success: true, email, sessionId: realSessionId, sessionData, checkoutData };

    } catch (error) {
        const msg = error?.message || String(error);
        errorTracker.logError('Orch', `失败: ${msg}`);
        const sid = db.getFlow1SessionByEmail(email)?.session_id;
        if (sid) {
            db.failFlow1Session(sid, msg);
            db.saveFlow1StepLog(sid, 'error', 99, 'failed', msg);
        }

        await errorTracker.handleError(sessionId, 'orch_failed', error, page, browserRef, {
            email,
            errorCode: error.code || 'UNKNOWN',
            keepWindowOpen: true,
            keepOpenMs: 60000
        });

        return { success: false, email, error: msg };
    } finally {
        if (browserRef) {
            try { await driver.close(browserRef.windowId); } catch (_) {}
        }
    }
}

// ==================== CLI ====================

async function main() {
    const args = process.argv.slice(2);
    const cmd = args[0];

    if (cmd === 'list') {
        errorTracker.logInfo('CLI', '=== 窗口状态 ===');
        const wins = await driver.listAll();
        if (wins.length === 0) {
            errorTracker.logInfo('CLI', '无运行中的窗口');
        } else {
            for (const w of wins) {
                const status = w.status === 'running' ? '运行中' : '已关闭';
                const error = w.isErrorKept ? ' [错误保持]' : '';
                errorTracker.logInfo('CLI', `  ${w.name} | ${status}${error} | id=${w.id} | proxy=${w.proxy || '(无)'}`);
            }
        }
        db.close();
        return;
    }

    if (cmd === 'status') {
        errorTracker.logInfo('CLI', '=== 会话状态 ===');
        const incomplete = db.getIncompleteFlow1Sessions();
        if (incomplete.length === 0) {
            errorTracker.logInfo('CLI', '无进行中的会话');
        } else {
            for (const s of incomplete) {
                errorTracker.logInfo('CLI', `  ${s.email} | ${s.status} | step=${s.step} | id=${s.session_id}`);
            }
        }
        const stats = db.getFlow1Stats();
        errorTracker.logInfo('CLI', `统计: 总=${stats.total} 完成=${stats.completed} 失败=${stats.failed} 进行中=${stats.inProgress}`);
        db.close();
        return;
    }

    if (cmd === 'fix') {
        const targetSid = args[1];
        if (!targetSid) {
            console.log('用法: node orchestrator.js fix <sessionId>');
            db.close();
            return;
        }
        const session = db.getFlow1Session(targetSid);
        if (!session) {
            errorTracker.logError('CLI', `会话不存在: ${targetSid}`);
            db.close();
            return;
        }
        errorTracker.logInfo('CLI', `修复会话: ${session.email} (${targetSid})`);
        // 标记错误已修复，让窗口可继续使用
        driver.markFixed(session.window_id, 'manual');
        errorTracker.markErrorFixed(targetSid, 'manual');
        db.close();
        return;
    }

    // 默认：运行流程
    const targetEmail = args.find(a => !a.startsWith('--'));
    const clientId = process.env.POOL_EMAIL_CLIENT_ID;
    const refreshToken = process.env.POOL_EMAIL_REFRESH_TOKEN;

    if (!clientId || !refreshToken) {
        errorTracker.logError('CLI', '请设置环境变量 POOL_EMAIL_CLIENT_ID 和 POOL_EMAIL_REFRESH_TOKEN');
        process.exit(1);
    }
    const emailCreds = { clientId, refreshToken };

    errorTracker.logInfo('Orch', '============================================================');
    errorTracker.logInfo('Orch', '  统一流程编排器 (Orchestrator)');
    errorTracker.logInfo('Orch', '  统一错误处理 + HTML快照 + 截图 + 错误保持 + Agent接入');
    errorTracker.logInfo('Orch', '============================================================');
    errorTracker.logInfo('Orch', `目标: ${targetEmail || '[所有待处理账号]'}`);
    errorTracker.logInfo('Orch', '============================================================');

    let accounts;
    if (targetEmail) {
        accounts = [{ email: targetEmail, creds: emailCreds }];
    } else {
        const allEmails = db.query(`
            SELECT p.email, p.client_id, p.refresh_token
            FROM pool_emails p
            LEFT JOIN flow1_sessions s ON p.email = s.email AND s.access_token IS NOT NULL AND s.access_token != ''
            WHERE p.is_active = 1 AND p.registered = 0
              AND (s.email IS NULL OR s.access_token IS NULL OR s.access_token = '')
            ORDER BY p.sort_order ASC
            LIMIT 10
        `);
        if (allEmails.length === 0) {
            errorTracker.logInfo('Orch', '所有账号都已注册且有 token');
            db.close();
            return;
        }
        accounts = allEmails.map(r => ({
            email: r.email,
            creds: { clientId: r.client_id || clientId, refreshToken: r.refresh_token || refreshToken }
        }));
    }

    errorTracker.logInfo('Orch', `找到 ${accounts.length} 个待处理账号`);

    let success = 0, failed = 0;
    for (const { email, creds } of accounts) {
        const result = await runOne(email, creds);
        if (result.success) success++;
        else failed++;
    }

    errorTracker.logInfo('Orch', `============================================================`);
    errorTracker.logInfo('Orch', `汇总: 完成=${success} 失败=${failed}`);
    errorTracker.logInfo('Orch', `============================================================`);

    db.close();
}

module.exports = { main };

if (require.main === module) {
    main().catch(e => {
        errorTracker.logError('Fatal', e.message);
        console.error(e.stack);
        db.close();
        process.exit(1);
    });
}

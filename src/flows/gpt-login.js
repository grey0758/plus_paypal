/**
 * GPT Login - 标准登录 / Session / Token 获取流程
 *
 * 核心职责：
 *   1. 打开浏览器，导航到 ChatGPT 登录页
 *   2. 使用 signup-automation.js 完成 UI 操作（邮箱填写、OTP 验证）
 *   3. 登录成功后从 /api/auth/session 获取 session 数据
 *   4. 将 token 和 session 数据持久化到 SQLite 数据库
 *
 * 依赖：
 *   - signup-automation.js  (UI 页面操作)
 *   - wremail.js           (邮件验证码获取)
 *   - driver.js            (浏览器驱动)
 *   - db.js                (数据持久化)
 */

const driver = require('../browser/driver');
const signup = require('../browser/signup-automation');
const wremail = require('../services/wremail');
const db = require('../core/db');
const paths = require('../core/paths');
const fs = require('fs');
const path = require('path');

const SLEEP = signup.sleep;

/* =====================================================================
   Session 获取（5 种解析方式，按可靠性排序）
   ===================================================================== */

/**
 * 打开新标签页访问 /api/auth/session，提取 JSON 数据
 * 尝试 5 种解析方式：body innerText -> pre 标签 -> window.__session -> fetch in page -> axios
 */
async function fetchSessionFromNewTab(page) {
    const sessionPage = await page.context().newPage();
    try {
        await sessionPage.goto('https://chatgpt.com/api/auth/session', {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });
        await SLEEP(3000);

        const rawContent = await sessionPage.content();
        const bodyText = await sessionPage.evaluate(() => document.body?.innerText || '');

        let sessionData = null;
        const methods = [];

        // 方法1: 直接解析 body innerText（纯 JSON 响应）
        if (bodyText?.trim().startsWith('{')) {
            try {
                sessionData = JSON.parse(bodyText.trim());
                methods.push('body');
            } catch (_) {}
        }

        // 方法2: 提取 <pre> 标签内容（最可靠，已在测试中验证）
        if (!sessionData?.user) {
            try {
                const preText = await sessionPage.evaluate(() => {
                    const pre = document.querySelector('pre');
                    return pre?.textContent || '';
                });
                if (preText?.trim().startsWith('{')) {
                    sessionData = JSON.parse(preText.trim());
                    methods.push('pre');
                }
            } catch (_) {}
        }

        // 方法3: 提取 window.__session 变量
        if (!sessionData?.user) {
            try {
                const match = rawContent.match(/window\.__session\s*=\s*({.*?});/s);
                if (match) {
                    sessionData = JSON.parse(match[1]);
                    methods.push('window.__session');
                }
            } catch (_) {}
        }

        // 方法4: 在页面内用 fetch 获取（共享同源 cookie）
        if (!sessionData?.user) {
            try {
                const resp = await sessionPage.evaluate(async () => {
                    const r = await fetch('/api/auth/session');
                    return r.ok ? await r.text() : '';
                });
                if (resp?.trim().startsWith('{')) {
                    sessionData = JSON.parse(resp.trim());
                    methods.push('fetch');
                }
            } catch (_) {}
        }

        // 方法5: 用 axios 携带 cookie 请求（兜底）
        if (!sessionData?.user) {
            try {
                const cookies = await page.context().cookies('https://chatgpt.com');
                const cookieStr = cookies.map(c => `${c.name}=${c.value}`).join('; ');
                const resp = await require('axios').get('https://chatgpt.com/api/auth/session', {
                    headers: {
                        'Accept': 'application/json',
                        'Origin': 'https://chatgpt.com',
                        'Referer': 'https://chatgpt.com/',
                        'Cookie': cookieStr
                    },
                    timeout: 15000
                });
                if (resp.data?.user) {
                    sessionData = resp.data;
                    methods.push('axios');
                }
            } catch (_) {}
        }

        if (sessionData?.user) {
            console.log(`[Session] 获取成功 (${methods.join('|')}): ${sessionData.user?.email}`);
            return sessionData;
        }

        console.log('[Session] 所有解析方式均失败');
        return null;

    } finally {
        await sessionPage.close();
    }
}

/* =====================================================================
   数据库持久化
   ===================================================================== */

/**
 * 将 session 数据保存到数据库（统一写到 flow1_sessions）
 */
function saveSessionToDb(email, sessionData, sessionId) {
    const expiresIn = sessionData.expires
        ? Math.floor((new Date(sessionData.expires) - Date.now()) / 1000)
        : 7776000;

    const expiresAt = sessionData.expires || null;
    const user = sessionData.user || {};
    const account = sessionData.account || {};

    db.saveFlow1Session(email, sessionData, sessionId, {
        accessToken: sessionData.accessToken || '',
        refreshToken: sessionData.sessionToken || '',
        idToken: sessionData.idToken || '',
        sessionToken: sessionData.sessionToken || '',
        expiresAt,
        expiresIn,
        userId: user.id || '',
        userName: user.name || '',
        userEmail: user.email || '',
        chatgptAccountId: account.id || user.id || '',
        chatgptPlanType: account.planType || 'plus',
        userData: JSON.stringify(sessionData),
        emailStatus: 'registered',
        status: 'completed',
        step: 'login_done'
    });

    db.markEmailRegistered(email);

    console.log(`[DB] 已保存到 flow1_sessions (email: ${email})`);
}

/**
 * 导出协议文件（sub2api 兼容格式）
 */
function exportProtocolFile(email, sessionData) {
    const exportDir = paths.EXPORTS_DIR;
    if (!fs.existsSync(exportDir)) {
        fs.mkdirSync(exportDir, { recursive: true });
    }

    const user = sessionData.user || {};
    const account = sessionData.account || {};
    const accessToken = sessionData.accessToken || '';
    const sessionToken = sessionData.sessionToken || '';

    const sub2apiData = {
        exported_at: new Date().toISOString(),
        proxies: [],
        accounts: [{
            name: email,
            platform: 'openai',
            type: 'chatgpt',
            credentials: {
                access_token: accessToken,
                session_token: sessionToken,
                chatgpt_account_id: account.id || user.id || '',
                expires_at: sessionData.expires || null,
                organization_id: '',
                refresh_token: ''
            },
            extra: {
                email,
                user_id: user.id,
                sub: user.sub,
                plan_type: account.planType || 'plus'
            },
            concurrency: 10,
            priority: 1,
            rate_multiplier: 1,
            auto_pause_on_expired: true,
            plan_type: account.planType || 'plus'
        }]
    };

    const safeEmail = email.replace(/[@.]/g, '_');
    const filepath = path.join(exportDir, `${safeEmail}.json`);
    fs.writeFileSync(filepath, JSON.stringify(sub2apiData, null, 2), 'utf-8');
    console.log(`[Export] 协议文件: ${filepath}`);

    const rawPath = path.join(exportDir, `${safeEmail}_raw.json`);
    fs.writeFileSync(rawPath, JSON.stringify(sessionData, null, 2), 'utf-8');
    console.log(`[Export] 原始数据: ${rawPath}`);

    return filepath;
}

// 修正 import
/* =====================================================================
   主流程：runLoginFlow
   ===================================================================== */

/**
 * 标准登录流程
 *
 * @param {string} email           邮箱地址
 * @param {object} options
 * @param {object} options.emailCredentials  { client_id, refresh_token }
 * @param {string} options.password          密码（可选，已注册账号需要）
 * @param {string} options.proxyUrl          代理 URL
 * @param {string} options.region             地区（默认 US）
 * @param {string} options.sessionId         会话 ID
 * @param {boolean} options.saveToDb          是否保存到数据库（默认 true）
 * @param {boolean} options.exportFile        是否导出协议文件（默认 false）
 * @returns {object} { success, email, sessionId, session, token, error }
 */
async function runLoginFlow(email, options = {}) {
    // 如果未传 email，从数据库池中获取一个可用的邮箱
    let resolvedEmail = email;
    let resolvedCredentials = { ...options.emailCredentials };

    if (!resolvedEmail) {
        const poolEmail = db.getAvailableEmail();
        if (!poolEmail) {
            return { success: false, email: null, sessionId: options.sessionId || `gpt-login-${Date.now()}`, error: '没有可用的未注册邮箱', browserRef: null, page: null };
        }
        resolvedEmail = poolEmail.email;
        resolvedCredentials = {
            client_id: poolEmail.client_id || '',
            refresh_token: poolEmail.refresh_token || ''
        };
        console.log(`[LoginFlow] 从数据库池获取邮箱: ${resolvedEmail}`);
    }

    const {
        password = '',
        proxyUrl = '',
        region = 'US',
        sessionId = `gpt-login-${Date.now()}`,
        saveToDb = true,
        exportFile = false,
        keepOpen = false,
        browserMode = driver.BROWSER_MODE.PROGRAMMATIC,
        browserLabel = region
    } = options;

    console.log('='.repeat(60));
    console.log(`[LoginFlow] 开始  email=${resolvedEmail}  sessionId=${sessionId}  keepOpen=${keepOpen}`);
    console.log('='.repeat(60));

    let browserRef = null;

    try {
        // Step 1: 打开浏览器
        console.log('[Step 1] 打开浏览器...');
        browserRef = await driver.open({
            proxyUrl,
            region,
            scope: 'openai',
            startUrl: 'https://chatgpt.com/auth/login',
            mode: options.browserMode || driver.BROWSER_MODE.PROGRAMMATIC,
            label: options.browserLabel || region
        });
        const page = browserRef.page;
        console.log(`[Step 1] 窗口已打开  windowId=${browserRef.windowId}  proxy=${browserRef.proxy || '无'}`);

        // Step 2: 导航到登录页（网络错误时关闭并重新打开浏览器，BitBrowser 自动刷新代理）
        console.log('[Step 2] 导航到登录页...');
        let navAttempts = 0;
        const maxNavAttempts = 3;
        let navOk = false;

        while (navAttempts < maxNavAttempts && !navOk) {
            navAttempts++;
            try {
                await page.goto('https://chatgpt.com/auth/login', {
                    waitUntil: 'domcontentloaded',
                    timeout: 60000
                });
                navOk = true;
            } catch (e) {
                const isNetError = /net::|err_connection|ECONNREFUSED/i.test(e.message);
                if (isNetError && navAttempts < maxNavAttempts) {
                    console.warn(`[Step 2] 网络错误 (${navAttempts}/${maxNavAttempts}): ${e.message.substring(0, 100)}，关闭浏览器重新打开...`);
                    // 关闭当前浏览器，BitBrowser 会自动刷新代理
                    await driver.close(browserRef.windowId).catch(() => {});
                    await SLEEP(5000);
                    // 重新打开浏览器
                    browserRef = await driver.open({
                        proxyUrl,
                        region,
                        scope: 'openai',
                        startUrl: '',
                        mode: options.browserMode || driver.BROWSER_MODE.PROGRAMMATIC,
                        label: options.browserLabel || region
                    });
                    console.log(`[Step 2] 浏览器已重新打开  windowId=${browserRef.windowId}  proxy=${browserRef.proxy || '无'}`);
                    navOk = false; // 保持 false，继续循环重试
                } else {
                    throw e;
                }
            }
        }

        if (!navOk) {
            throw new Error(`导航到登录页失败，已重试 ${navAttempts} 次`);
        }

        await SLEEP(5000);

        // 截图确认页面加载
        const snapPath = paths.getSnapshotPath(sessionId, 'step2-loaded', 'png');
        await page.screenshot({ path: snapPath }).catch(() => {});
        console.log(`[Step 2] 截图已保存: step2-loaded`);

        const initialState = await signup.inspectSignupEntryState(page);
        console.log(`[Step 2] 页面状态: ${initialState.state}  URL: ${page.url()}`);

        // Step 3: 等待页面就绪并填写邮箱
        console.log('[Step 3] 等待页面就绪...');
        const readyResult = await signup.ensureSignupEntryReady(page, { timeout: 45000 });
        if (!readyResult.ready) {
            throw new Error(`页面未就绪: ${JSON.stringify(readyResult.snapshot)}`);
        }

        // 检测是否已登录
        if (await signup.isLikelyLoggedInChatgptHome(page)) {
            console.log('[Step 3] 已登录，跳过邮箱填写');
        } else {
            console.log('[Step 3] 填写邮箱并继续...');
            const fillResult = await signup.fillSignupEmailAndContinue(page, resolvedEmail, {
                maxRetries: 3,
                waitForNavMs: 60000
            });
            console.log(`[Step 3] 填写结果: ${fillResult.state}  URL: ${fillResult.url || page.url()}`);

            if (fillResult.state === 'error') {
                throw new Error(`填写邮箱失败: ${fillResult.error || '未知错误'}`);
            }
        }

        // Step 4: 等待 OTP 输入框并获取验证码
        console.log('[Step 4] 等待 OTP 输入框...');
        const otpReady = await signup.waitForOtpInput(page, { timeout: 15000 });
        if (!otpReady) {
            // 如果没有 OTP 输入框，可能是已登录或跳过了
            if (await signup.isLikelyLoggedInChatgptHome(page)) {
                console.log('[Step 4] 未检测到 OTP，已登录');
            } else {
                console.log('[Step 4] 未检测到 OTP 输入框，继续等待...');
            }
        } else {
            console.log('[Step 4] 获取验证码...');
            const result = await wremail.getCode(
                resolvedEmail.toLowerCase(),
                resolvedCredentials.client_id,
                resolvedCredentials.refresh_token,
                (round) => {
                    if (round % 10 === 0) console.log(`[OTP] 轮询: ${round}...`);
                }
            );

            if (!result?.code) {
                throw new Error('未获取到验证码');
            }

            const code = result.code;
            console.log(`[Step 4] 填写验证码: ${code}`);
            await signup.fillVerificationCode(page, code, { timeout: 30000 });
        }

        // Step 5: 等待登录完成（期间自动处理中间页面如 about-you / profile 等）
        console.log('[Step 5] 等待登录完成...');
        let loginOk = await signup.isLikelyLoggedInChatgptHome(page);
        let waited = 0;
        while (!loginOk && waited < 120) {
            await SLEEP(1000);
            waited++;

            const url = page.url();

            // 检测 about-you / profile 注册资料页：自动填写姓名+年龄
            // 排除 chrome-error: 等无效 URL
            const isValidPage = url && !url.startsWith('chrome-error:') && !url.startsWith('about:');
            if (isValidPage && (signup.isAboutYouPage(page) || /\/about-you|\/profile/i.test(url))) {
                console.log(`[Step 5] 检测到 about-you 页面，填写姓名和年龄...`);
                try {
                    const snapPath = paths.getSnapshotPath(sessionId, 'step5-about-you', 'png');
                    await page.screenshot({ path: snapPath }).catch(() => {});
                    await signup.fillNameAndBirthday(page, 'John', 'Doe', '1995', '6', '15');
                    console.log(`[Step 5] about-you 已填写，等待跳转...`);
                    await SLEEP(3000);
                    if (await signup.isLikelyLoggedInChatgptHome(page)) {
                        loginOk = true;
                        break;
                    }
                } catch (e) {
                    console.warn(`[Step 5] about-you 填写失败: ${e.message}`);
                }
            }

            // 检测页面崩溃（chrome-error:），截图诊断
            if (url.startsWith('chrome-error:') || url.startsWith('about:')) {
                if (waited % 5 === 0) {
                    const snapPath = paths.getSnapshotPath(sessionId, 'step5-chrome-error', 'png');
                    await page.screenshot({ path: snapPath }).catch(() => {});
                    console.warn(`[Step 5] 检测到页面崩溃: ${url}，等待恢复...`);
                }
            }

            if (waited % 10 === 0) {
                console.log(`[Step 5] 等待中 ${waited}s  URL=${url}`);
            }
            loginOk = await signup.isLikelyLoggedInChatgptHome(page);
        }

        if (!loginOk) {
            throw new Error(`等待登录超时 (${waited}s)  URL=${page.url()}`);
        }
        console.log(`[Step 5] 登录成功 (${waited}s)  URL=${page.url()}`);
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        await SLEEP(3000);

        // Step 6: 获取 session 数据
        console.log('[Step 6] 获取 session 数据...');
        const sessionData = await fetchSessionFromNewTab(page);

        if (!sessionData?.user) {
            throw new Error('无法获取 session 数据');
        }

        const user = sessionData.user;
        const account = sessionData.account || {};
        console.log(`[Step 6] 用户: ${user.email || user.name}`);
        console.log(`[Step 6] Plan: ${account.planType || 'plus'}`);
        console.log(`[Step 6] AccessToken: ${(sessionData.accessToken || '').length} chars`);
        console.log(`[Step 6] SessionToken: ${(sessionData.sessionToken || '').length} chars`);
        console.log(`[Step 6] Expires: ${sessionData.expires}`);

        // Step 7: 持久化
        if (saveToDb) {
            console.log('[Step 7] 保存到数据库...');
            saveSessionToDb(resolvedEmail, sessionData, sessionId);
        }

        if (exportFile) {
            console.log('[Step 7] 导出协议文件...');
            exportProtocolFile(resolvedEmail, sessionData);
        }

        console.log('='.repeat(60));
        console.log(`[LoginFlow] 完成  success=true  email=${user.email}  plan=${account.planType}`);
        console.log('='.repeat(60));

        const result = {
            success: true,
            email: user.email || resolvedEmail,
            sessionId,
            session: sessionData,
            browserRef,
            page
        };

        // 如果 keepOpen，由调用方负责关闭浏览器
        if (!keepOpen && browserRef) {
            try { await driver.close(browserRef.windowId); } catch (_) {}
        }

        return result;

    } catch (err) {
        const msg = err?.message || String(err);
        console.error(`[LoginFlow] 失败: ${msg}`);

        if (browserRef) {
            console.log(`[LoginFlow] 错误保持: windowId=${browserRef.windowId}`);
        }

        const result = {
            success: false,
            email: resolvedEmail,
            sessionId,
            error: msg,
            browserRef,
            page: browserRef?.page
        };

        if (!keepOpen && browserRef) {
            try { await driver.close(browserRef.windowId); } catch (_) {}
        }

        return result;
    }
}

module.exports = {
    runLoginFlow,
    fetchSessionFromNewTab,
    saveSessionToDb,
    exportProtocolFile
};

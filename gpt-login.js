/**
 * GPT 登录核心模块
 * 
 * 自动兼容注册和登录流程，通过 wremail 邮件 API 获取验证码
 * 登录成功后打开新标签获取 /api/auth/session 的 JSON 数据
 */

const axios = require('axios');
const path = require('path');
const fs = require('fs');

const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const wremailModule = require('./wremail-module');
const db = require('./db');

const OTP_INPUT_SELECTORS = [
    'input[autocomplete="one-time-code"]',
    'input[inputmode="numeric"]',
    'input[name="code"]',
    'input[type="tel"]',
    'input[type="text"]'
];

const MAX_OTP_RETRIES = 5;

/**
 * 人类化输入
 */
async function humanType(page, selector, text) {
    await page.focus(selector);
    for (const char of text) {
        await page.type(selector, char, { delay: Math.random() * 100 + 50 });
    }
}

/**
 * 人类化点击
 */
async function humanClick(page, selector) {
    const element = await page.waitForSelector(selector, { visible: true });
    await element.hover();
    await new Promise(r => setTimeout(r, Math.random() * 500 + 200));
    await element.click();
}

/**
 * 清除并输入
 */
async function clearAndType(page, selector, text) {
    const input = page.locator(selector).first();
    await input.waitFor({ state: 'visible', timeout: 30000 });
    await input.click({ clickCount: 3 });
    await input.fill('');
    await new Promise(r => setTimeout(r, Math.random() * 400 + 150));
    await humanType(page, selector, text);
}

/**
 * 检测验证码错误
 */
async function isOtpIncorrect(page) {
    const errorPatterns = [
        '代码不正确', 'code incorrect', 'the code is incorrect',
        'invalid code', 'incorrect code'
    ];
    try {
        const bodyText = String(await page.textContent('body', { timeout: 4000 }).catch(() => '') || '').toLowerCase();
        return errorPatterns.some(pattern => bodyText.includes(pattern.toLowerCase()));
    } catch (_) {
        return false;
    }
}

/**
 * 检测是否已登录成功
 */
async function isLoggedIn(page) {
    try {
        const url = page.url();
        if (url.includes('chatgpt.com') && !url.includes('/auth/') && !url.includes('/login') && !url.includes('/email-verification')) {
            return true;
        }
        if (url.includes('/c/') || url.includes('/chat/')) {
            return true;
        }
        return false;
    } catch (_) {
        return false;
    }
}

/**
 * 检测是否在邮箱验证页面
 */
async function isEmailVerificationPage(page) {
    try {
        const url = page.url();
        return url.includes('/email-verification') || url.includes('email-verification');
    } catch (_) {
        return false;
    }
}

/**
 * 等待邮箱验证完成
 */
async function waitForEmailVerification(page, emailCredentials, timeout = 120000) {
    const deadline = Date.now() + timeout;
    
    while (Date.now() < deadline) {
        // 检查是否已登录
        if (await isLoggedIn(page)) {
            console.log('[EmailVerify] 验证完成，已登录');
            return true;
        }
        
        // 检查是否仍在验证页面
        if (await isEmailVerificationPage(page)) {
            console.log('[EmailVerify] 仍在验证页面，等待...');
            await page.waitForTimeout(5000);
            continue;
        }
        
        // 其他情况
        await page.waitForTimeout(1000);
    }
    
    return false;
}

/**
 * 等待页面加载
 */
async function waitForEmailInput(page, timeout = 60000) {
    const deadline = Date.now() + timeout;
    
    while (Date.now() < deadline) {
        const url = page.url();
        console.log('[Email] 当前 URL:', url);
        
        if (await isLoggedIn(page)) {
            return 'LOGGED_IN';
        }
        
        const emailSelectors = [
            'input[type="email"]',
            'input[name="email"]',
            'input[placeholder*="email" i]'
        ];
        
        for (const selector of emailSelectors) {
            try {
                const locator = page.locator(selector).first();
                if (await locator.isVisible({ timeout: 1000 }).catch(() => false)) {
                    return selector;
                }
            } catch (_) {}
        }
        
        await page.waitForTimeout(1000);
    }
    
    return null;
}

/**
 * 等待 OTP 输入框
 */
async function findVisibleOtpSelector(page, timeout = 60000) {
    const deadline = Date.now() + timeout;
    
    while (Date.now() < deadline) {
        if (await isLoggedIn(page)) {
            return 'LOGGED_IN';
        }
        
        for (const selector of OTP_INPUT_SELECTORS) {
            const locator = page.locator(selector).first();
            if (await locator.isVisible().catch(() => false)) {
                return selector;
            }
        }
        
        try {
            const passwordInput = page.locator('input[type="password"]').first();
            if (await passwordInput.isVisible({ timeout: 1000 }).catch(() => false)) {
                return 'PASSWORD_INPUT';
            }
        } catch (_) {}
        
        await page.waitForTimeout(500);
    }
    
    return null;
}

/**
 * 处理密码输入
 */
async function handlePasswordInput(page, password) {
    console.log('[Login] 输入密码...');
    const passwordInput = page.locator('input[type="password"]').first();
    await passwordInput.waitFor({ state: 'visible', timeout: 30000 });
    await clearAndType(page, 'input[type="password"]', password);
    await new Promise(r => setTimeout(r, Math.random() * 500 + 300));
    await humanClick(page, 'button[type="submit"]');
    await new Promise(r => setTimeout(r, 3000));
}

/**
 * 提交 OTP 并重试
 */
async function submitOtpWithRetry(page, email, emailCredentials, password = '', maxAttempts = MAX_OTP_RETRIES) {
    let lastCode = '';
    const normalizedEmail = email.toLowerCase();
    
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (await isLoggedIn(page)) {
            return 'LOGGED_IN';
        }
        
        try {
            const passwordInput = page.locator('input[type="password"]').first();
            if (await passwordInput.isVisible({ timeout: 1000 }).catch(() => false)) {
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
            code = await wremailModule.fetchEmailCode({
                email: normalizedEmail,
                clientId: emailCredentials.client_id,
                refreshToken: emailCredentials.refresh_token,
                excludeCode: lastCode,
                maxRetries: attempt === 1 ? 30 : 36,
                interval: 5000,
                onProgress: async (round, total) => {
                    if (round % 10 === 0) {
                        console.log(`[OTP] 轮询验证码: ${round}/${total}`);
                    }
                }
            });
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

/**
 * 从新标签页获取 session JSON
 */
async function fetchSessionFromNewTab(page) {
    console.log('[Session] 打开新标签页获取 session 数据...');
    
    try {
        // 创建新标签页
        const sessionPage = await page.context().newPage();
        
        // 导航到 session API
        console.log('[Session] 导航到 /api/auth/session...');
        await sessionPage.goto('https://chatgpt.com/api/auth/session', {
            waitUntil: 'domcontentloaded',
            timeout: 30000
        });
        
        // 等待内容加载
        await new Promise(r => setTimeout(r, 3000));
        
        // 获取页面内容
        const content = await sessionPage.content();
        console.log('[Session] 页面内容长度:', content.length);
        
        // 提取 JSON
        let sessionData = null;
        
        // 方法1: 直接解析整个页面内容
        try {
            sessionData = JSON.parse(content);
            console.log('[Session] 直接解析成功');
        } catch (_) {}
        
        // 方法2: 提取 <pre> 或 body 中的 JSON
        if (!sessionData || !sessionData.user) {
            const bodyText = await sessionPage.evaluate(() => document.body?.innerText || '');
            console.log('[Session] Body 文本长度:', bodyText.length);
            
            try {
                sessionData = JSON.parse(bodyText);
                console.log('[Session] 从 body 解析成功');
            } catch (_) {
                // 尝试提取 pre 标签内容
                const preContent = await sessionPage.evaluate(() => {
                    const pre = document.querySelector('pre');
                    return pre ? pre.textContent : '';
                });
                
                if (preContent) {
                    try {
                        sessionData = JSON.parse(preContent);
                        console.log('[Session] 从 pre 标签解析成功');
                    } catch (_) {}
                }
            }
        }
        
        // 关闭标签页
        await sessionPage.close();
        
        if (sessionData && sessionData.user) {
            console.log('[Session] ✅ 获取成功!');
            console.log('[Session] 用户:', sessionData.user?.email || sessionData.user?.name);
            console.log('[Session] Plan:', sessionData.account?.planType);
            console.log('[Session] AccessToken 长度:', (sessionData.accessToken || '').length);
            console.log('[Session] SessionToken 长度:', (sessionData.sessionToken || '').length);
            return sessionData;
        }
        
        console.log('[Session] ⚠️ 未获取到有效数据');
        return null;
        
    } catch (error) {
        console.error('[Session] 获取失败:', error.message);
        return null;
    }
}

/**
 * 导出协议文件
 */
function exportProtocolFile(email, sessionData) {
    const exportDir = path.join(__dirname, 'exports');
    if (!fs.existsSync(exportDir)) {
        fs.mkdirSync(exportDir, { recursive: true });
    }
    
    const user = sessionData.user || {};
    const account = sessionData.account || {};
    const accessToken = sessionData.accessToken || sessionData.access_token || '';
    const sessionToken = sessionData.sessionToken || sessionData.session_token || '';
    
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
                email: email,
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
    
    const filepath = path.join(exportDir, `${email.replace(/[@.]/g, '_')}.json`);
    fs.writeFileSync(filepath, JSON.stringify(sub2apiData, null, 2), 'utf-8');
    
    console.log(`[Export] 协议文件已导出: ${filepath}`);
    
    // 同时导出原始 session 数据
    const rawPath = path.join(exportDir, `${email.replace(/[@.]/g, '_')}_raw.json`);
    fs.writeFileSync(rawPath, JSON.stringify(sessionData, null, 2), 'utf-8');
    console.log(`[Export] 原始数据已导出: ${rawPath}`);
    
    return filepath;
}

/**
 * 主登录流程
 */
async function runLoginFlow(email, options = {}) {
    const {
        emailCredentials = {},
        password = '',
        proxyUrl = '',
        region = 'US',
        sessionId = `gpt-login-${Date.now()}`
    } = options;
    
    console.log('='.repeat(60));
    console.log(`[GPT Login] 开始登录流程`);
    console.log(`[GPT Login] 邮箱: ${email}`);
    console.log(`[GPT Login] 会话ID: ${sessionId}`);
    console.log('='.repeat(60));
    
    let channel = null;
    let page = null;
    let result = null;
    
    try {
        // 1. 打开浏览器
        console.log('[Step 1] 打开浏览器...');
        channel = await BrowserChannel.open({
            proxyUrl: proxyUrl,
            region: region,
            scope: 'openai',
            startUrl: 'https://chatgpt.com/auth/login',
            verifyProxy: false
        });
        page = await channel.getPage();
        
        console.log(`[Step 1] 浏览器已打开，窗口ID: ${channel.windowId}`);
        if (channel.proxyIpInfo) {
            console.log(`[Step 1] 代理 IP: ${channel.proxyIpInfo.ip}`);
        }
        
        // 2. 导航到登录页
        console.log('[Step 2] 导航到登录页...');
        await page.goto('https://chatgpt.com/auth/login', { 
            waitUntil: 'domcontentloaded', 
            timeout: 120000 
        });
        await new Promise(r => setTimeout(r, 5000));
        
        // 3. 等待并输入邮箱
        console.log('[Step 3] 等待邮箱输入框...');
        const emailSelector = await waitForEmailInput(page);
        
        if (emailSelector === 'LOGGED_IN') {
            console.log('[Step 3] 已登录');
        } else if (emailSelector) {
            console.log('[Step 3] 输入邮箱...');
            await clearAndType(page, emailSelector, email);
            await new Promise(r => setTimeout(r, Math.random() * 1000 + 500));
            await humanClick(page, 'button[type="submit"]');
            await new Promise(r => setTimeout(r, 3000));
        } else {
            throw new Error('未找到邮箱输入框');
        }
        
        // 4. 获取并提交验证码
        console.log('[Step 4] 获取并提交验证码...');
        await submitOtpWithRetry(page, email, emailCredentials, password);
        
        // 5. 等待页面跳转
        console.log('[Step 5] 等待页面跳转...');
        
        // 检查是否跳转到邮箱验证页面
        if (await isEmailVerificationPage(page)) {
            console.log('[Step 5] 检测到邮箱验证页面，等待验证完成...');
            const verified = await waitForEmailVerification(page, emailCredentials);
            if (verified) {
                console.log('[Step 5] 邮箱验证完成');
            }
        }
        
        let maxWait = 60;
        while (maxWait > 0 && !(await isLoggedIn(page))) {
            // 也检查邮箱验证页面
            if (await isEmailVerificationPage(page)) {
                console.log('[Step 5] 检测到邮箱验证页面...');
                await waitForEmailVerification(page, emailCredentials);
                break;
            }
            await page.waitForTimeout(1000);
            maxWait--;
        }
        
        console.log('[Step 5] 当前 URL:', page.url());
        
        if (!(await isLoggedIn(page))) {
            throw new Error('等待登录成功超时');
        }
        
        // 等待页面加载
        await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
        await new Promise(r => setTimeout(r, 5000));
        
        // 6. 从新标签页获取 session 数据
        console.log('[Step 6] 获取 session 数据...');
        result = await fetchSessionFromNewTab(page);
        
        if (!result || !result.user) {
            throw new Error('无法获取 session 数据');
        }
        
        console.log('='.repeat(60));
        console.log('[GPT Login] 登录成功!');
        console.log(`[GPT Login] 用户: ${result.user.name || result.user.email || email}`);
        console.log(`[GPT Login] 邮箱: ${result.user.email || email}`);
        console.log(`[GPT Login] Plan: ${result.account?.planType || 'plus'}`);
        console.log(`[GPT Login] User ID: ${result.user.id || 'N/A'}`);
        console.log(`[GPT Login] Account ID: ${result.account?.id || 'N/A'}`);
        console.log(`[GPT Login] AccessToken 长度: ${(result.accessToken || '').length}`);
        console.log(`[GPT Login] SessionToken 长度: ${(result.sessionToken || '').length}`);
        console.log('='.repeat(60));
        
        // 7. 保存结果
        console.log('[Step 7] 保存结果...');
        
        const tokenData = {
            access_token: result.accessToken || '',
            refresh_token: result.sessionToken || '',
            id_token: '',
            token_type: 'Bearer',
            expires_in: result.expires ? Math.floor((new Date(result.expires) - Date.now()) / 1000) : 3600,
            account_id: result.account?.id || result.user?.id || '',
            user_id: result.user?.id || '',
            plan_type: result.account?.planType || 'plus',
            sub: result.user?.sub || result.user?.id || '',
            user_data: JSON.stringify(result)
        };
        
        await db.saveAccessToken(email, tokenData, sessionId);
        await db.markEmailRegistered(email);
        
        const exportPath = exportProtocolFile(email, result);
        
        return {
            success: true,
            email,
            sessionId,
            token: result,
            exportPath
        };
        
    } catch (error) {
        const errorMessage = error?.message || String(error);
        
        console.error('='.repeat(60));
        console.error(`[GPT Login] 登录失败: ${errorMessage}`);
        console.error('='.repeat(60));
        
        if (page) {
            try {
                await page.screenshot({ path: `error_${Date.now()}.png` });
                console.log(`[Error] 截图已保存: error_${Date.now()}.png`);
            } catch (e) {}
        }
        
        return {
            success: false,
            email,
            sessionId,
            error: errorMessage
        };
        
    } finally {
        console.log('[Step 8] 清理资源...');
        
        if (channel) {
            try {
                await channel.close();
            } catch (e) {}
        }
        
        console.log('[Step 8] 资源已清理完成');
    }
}

module.exports = {
    runLoginFlow,
    fetchSessionFromNewTab,
    exportProtocolFile
};

/**
 * OAuth 登录模块 - plus_paypal 项目
 * 
 * 从旧项目 oauth_login.js 提取并使用本项目模块重写
 * 
 * 核心功能:
 * - BitBrowser 浏览器调用（最强指纹模式）
 * - 手机号获取和验证码获取（使用本地数据库模块）
 * - 邮箱验证码获取（使用 wyx66 API）
 * - OAuth 回调和 token 交换
 * - CPA/JSON 协议文件导出
 * 
 * 最终产物: CPA 协议文件和 sub2api 协议文件
 */

const axios = require('axios');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const http = require('http');

// 导入本项目模块
const { BrowserChannel } = require('./bitbrowser-module/browser-channel');
const { parseProxy } = require('./bitbrowser-module');
const wremailModule = require('./wremail-module');
const db = require('./database-module');
const proxyModule = require('./proxy-module');

// ==================== 配置 ====================

const CONFIG = {
    // OAuth 配置
    clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
    redirectUri: 'http://localhost:1455/auth/callback',
    authEndpoint: 'https://auth.openai.com/oauth/authorize',
    tokenEndpoint: 'https://auth.openai.com/oauth/token',
    
    // 回调服务器端口
    callbackPort: 1455,
    
    // 数据库配置
    db: {
        host: process.env.DB_HOST || '103.73.161.157',
        port: Number(process.env.DB_PORT || '3306'),
        user: process.env.DB_USER || 'plus_app',
        password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: process.env.DB_NAME || 'plus_papay'
    }
};

// ==================== 全局状态 ====================

let _callbackServer = null;
let _callbackCode = null;
let _callbackState = null;
let _callbackResolve = null;
let _emailCredentials = {};
let _phoneVerificationAttempted = false;

// ==================== 工具函数 ====================

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/**
 * 生成 PKCE 校验对
 */
function generatePKCE() {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
}

/**
 * JWT Payload 解码
 */
function decodeJwt(token) {
    try {
        const base64Payload = token.split('.')[1];
        const payload = Buffer.from(base64Payload, 'base64').toString();
        return JSON.parse(payload);
    } catch (e) {
        return {};
    }
}

/**
 * 格式化时间戳为 UTC+8
 */
function formatUtc8Timestamp(timestampMs) {
    const value = Number(timestampMs || 0);
    if (!Number.isFinite(value) || value <= 0) {
        return '';
    }
    return new Date(value + (8 * 60 * 60 * 1000))
        .toISOString()
        .replace(/\.\d{3}Z$/, '+08:00');
}

// ==================== 回调服务器 ====================

/**
 * 启动回调服务器
 */
function startCallbackServer() {
    return new Promise((resolve) => {
        if (_callbackServer) {
            _callbackServer.close(() => {
                _callbackServer = null;
                _callbackCode = null;
                _callbackState = null;
                _callbackResolve = null;
                setTimeout(() => {
                    createAndListenServer(resolve);
                }, 500);
            });
        } else {
            createAndListenServer(resolve);
        }
    });
}

function createAndListenServer(resolve) {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, `http://localhost:${CONFIG.callbackPort}`);
        if (url.pathname === '/auth/callback') {
            const code = url.searchParams.get('code');
            const state = url.searchParams.get('state');
            console.log(`[回调服务器] 收到回调: code=${code ? code.substring(0, 20) + '...' : 'null'}, state=${state}`);
            _callbackCode = code;
            _callbackState = state;
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end('<html><body><h1>Authentication Successful</h1><p>You can close this window.</p></body></html>');
            if (_callbackResolve) {
                console.log(`[回调服务器] 触发 _callbackResolve`);
                _callbackResolve(_callbackCode);
            }
        } else {
            res.writeHead(404);
            res.end('Not Found');
        }
    });
    
    server.on('error', async (err) => {
        if (err.code === 'EADDRINUSE') {
            console.log('[回调服务器] 端口被占用，尝试杀掉进程...');
            try {
                const { execSync } = require('child_process');
                if (process.platform === 'win32') {
                    execSync('for /f "tokens=5" %a in (\'netstat -ano ^| findstr :1455 ^| findstr LISTENING\') do taskkill /F /PID %a', { stdio: 'ignore' });
                } else {
                    execSync("lsof -ti:1455 | xargs kill -9", { stdio: 'ignore' });
                }
                await new Promise(r => setTimeout(r, 1500));
                server.listen(CONFIG.callbackPort, () => {
                    _callbackServer = server;
                    resolve();
                });
                return;
            } catch (_2) {
                console.warn('[回调服务器] 无法杀掉占用进程');
            }
            resolve();
        } else {
            console.warn(`[回调服务器] 启动失败: ${err.message}`);
            resolve();
        }
    });
    
    server.listen(CONFIG.callbackPort, () => {
        console.log(`[回调服务器] 已启动，监听 localhost:${CONFIG.callbackPort}`);
        _callbackServer = server;
        resolve();
    });
}

/**
 * 关闭回调服务器
 */
function stopCallbackServer() {
    return new Promise((resolve) => {
        if (_callbackServer) {
            _callbackServer.close(() => {
                _callbackServer = null;
                _callbackCode = null;
                _callbackState = null;
                _callbackResolve = null;
                resolve();
            });
        } else {
            resolve();
        }
    });
}

// ==================== 人类模拟操作 ====================

async function humanType(page, selector, text) {
    await page.focus(selector);
    for (const char of text) {
        await page.type(selector, char, { delay: Math.random() * 100 + 50 });
    }
}

async function humanClick(page, selector) {
    const element = await page.waitForSelector(selector, { visible: true });
    await element.hover();
    await sleep(Math.random() * 500 + 200);
    await element.click();
}

async function clearAndType(page, selector, text) {
    const input = page.locator(selector).first();
    await input.waitFor({ state: 'visible', timeout: 30000 });
    await input.click({ clickCount: 3 });
    await input.fill('');
    await sleep(Math.random() * 400 + 150);
    await humanType(page, selector, text);
}

// ==================== 页面检测函数 ====================

async function isAddPhoneRequiredPage(page) {
    try {
        const url = String(page.url() || '').toLowerCase();
        const bodyText = String(await page.textContent('body', { timeout: 3000 }).catch(() => '') || '');
        return url.includes('/add-phone')
            || bodyText.includes('电话号码是必填项')
            || bodyText.includes('请继续添加电话号码')
            || bodyText.includes('我们将向该号码发送一次性验证码以进行验证')
            || bodyText.toLowerCase().includes('phone number');
    } catch (_) {
        return false;
    }
}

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

async function isOneTimeCodePage(page) {
    try {
        const bodyText = String(await page.textContent('body', { timeout: 3000 }).catch(() => '') || '');
        const url = String(page.url() || '').toLowerCase();
        return bodyText.toLowerCase().includes('one-time code')
            || bodyText.toLowerCase().includes('onetime code')
            || bodyText.toLowerCase().includes('一次性代码')
            || url.includes('one-time-code');
    } catch (_) {
        return false;
    }
}

async function isCodexAuthPage(page) {
    try {
        const bodyText = String(await page.textContent('body', { timeout: 3000 }).catch(() => '') || '');
        const isCodexPage = bodyText.includes('Sign in to Codex with ChatGPT')
            || bodyText.includes('Codex will not receive your chat history');
        if (isCodexPage) {
            console.log(`[Codex] 检测到 Codex 授权确认页面，自动点击 Continue...`);
            await sleep(2000);
            const continueBtn = page.locator('button[type="submit"]').filter({ hasText: /continue/i }).first();
            if (await continueBtn.isVisible().catch(() => false)) {
                await continueBtn.click({ force: true });
                await sleep(1000);
                return true;
            }
        }
        return false;
    } catch (_) {
        return false;
    }
}

async function isTimeoutErrorPage(page) {
    try {
        const bodyText = String(await page.textContent('body', { timeout: 3000 }).catch(() => '') || '');
        const url = String(page.url() || '').toLowerCase();
        return bodyText.includes('糟糕，出错了')
            || bodyText.includes('Operation timed out')
            || bodyText.includes('出错了')
            || url.includes('error');
    } catch (_) {
        return false;
    }
}

// ==================== 手机号验证 ====================

const OTP_INPUT_SELECTORS = [
    'input[autocomplete="one-time-code"]',
    'input[inputmode="numeric"]',
    'input[name="code"]',
    'input[type="tel"]',
    'input[maxlength="6"]',
    'input[maxlength="8"]',
    'input[aria-label*="code" i]',
    'input[placeholder*="code" i]',
    'input[placeholder*="验证码" i]',
    'input[placeholder*="登录代码" i]',
    'input[placeholder*="登录码" i]'
];

/**
 * 获取 Auth 手机号（从 oauth_phones 表）
 */
async function acquireOAuthPhone() {
    const phoneRecord = await db.getAvailableOAuthPhone('US');
    if (!phoneRecord) {
        throw new Error('没有可用的 OAuth 手机号');
    }
    console.log(`[OAuthPhone] 获取手机号: ${phoneRecord.phone}`);
    return phoneRecord;
}

/**
 * 释放 OAuth 手机号
 */
async function releaseOAuthPhone(phone) {
    if (!phone) return;
    await db.releaseOAuthPhone(phone);
    console.log(`[OAuthPhone] 释放手机号: ${phone}`);
}

/**
 * 轮询获取手机验证码
 */
async function pollAuthSMSCode(apiUrl, apiKey, timeoutMs = 120000) {
    const start = Date.now();
    
    while (Date.now() - start < timeoutMs) {
        try {
            // 调用接码 API
            const resp = await axios.get(apiUrl, { timeout: 15000 });
            const text = String(resp.data || '');
            
            // 解析验证码
            let code = null;
            if (text.startsWith('ok丨')) {
                const part = text.split('丨')[1]?.trim();
                if (part && /^\d{6}$/.test(part)) {
                    code = part;
                }
            } else if (text.startsWith('yes|')) {
                const match = text.match(/code[:\s]+(\d{6})/i);
                if (match) {
                    code = match[1];
                } else {
                    const strictMatch = text.match(/(\d{6})/);
                    if (strictMatch) code = strictMatch[1];
                }
            } else if (/^\d{6}$/.test(text.trim())) {
                code = text.trim();
            }
            
            if (code) {
                console.log(`[OAuthSMS] 获取验证码: ${code}`);
                return code;
            }
        } catch (err) {
            console.log(`[OAuthSMS] 请求出错: ${err.message}`);
        }
        
        await sleep(3000);
    }
    
    throw new Error('手机验证码获取超时');
}

/**
 * 处理手机验证
 */
async function resolvePhoneVerification(page) {
    _phoneVerificationAttempted = true;
    let phoneRecord = null;
    
    try {
        // 获取手机号
        phoneRecord = await acquireOAuthPhone();
        const phoneNumber = phoneRecord.phone;
        const apiUrl = phoneRecord.api_url;
        const apiKey = phoneRecord.api_key;
        
        // 去掉 +1 前缀
        const phoneDigits = phoneNumber.replace(/^\+1/, '').replace(/\D/g, '');
        
        console.log(`[OAuthPhone] 输入手机号: ${phoneDigits}`);
        
        // 输入手机号
        try {
            const telInput = page.locator('input[type="tel"], input[placeholder*="phone" i]').first();
            if (await telInput.isVisible().catch(() => false)) {
                await telInput.fill(phoneDigits);
            }
            await sleep(500);
            
            const sendBtn = page.locator('button[type="submit"]').filter({ hasText: /send|verify|发送|验证/i }).first();
            if (await sendBtn.isVisible().catch(() => false)) {
                await sendBtn.click();
            } else {
                await page.keyboard.press('Enter');
            }
        } catch (err) {
            console.warn(`[OAuthPhone] 输入手机号失败: ${err.message}`);
        }
        
        // 等待发送
        await sleep(5000);
        
        // 轮询验证码
        const code = await pollAuthSMSCode(apiUrl, apiKey, 120000);
        
        if (code) {
            console.log(`[OAuthSMS] 填入验证码: ${code}`);
            
            // 填入验证码
            try {
                const codeInput = page.locator('input[placeholder*="code" i], input[name="code"]').first();
                if (await codeInput.isVisible().catch(() => false)) {
                    await codeInput.fill(code);
                }
                await sleep(500);
                
                const submitBtn = page.locator('button[type="submit"]').filter({ hasText: /verify|confirm|验证|确认/i }).first();
                if (await submitBtn.isVisible().catch(() => false)) {
                    await submitBtn.click();
                } else {
                    await page.keyboard.press('Enter');
                }
                await sleep(3000);
            } catch (err) {
                console.warn(`[OAuthSMS] 填入验证码失败: ${err.message}`);
            }
        }
        
    } finally {
        if (phoneRecord) {
            await releaseOAuthPhone(phoneRecord.phone);
        }
    }
    
    return !(await isAddPhoneRequiredPage(page));
}

/**
 * 检查并处理手机验证
 */
async function assertNotAddPhoneRequired(page) {
    // 检查 Codex 授权页面
    if (await isCodexAuthPage(page)) {
        return;
    }
    
    if (await isAddPhoneRequiredPage(page)) {
        if (!_phoneVerificationAttempted) {
            console.warn(`[OAuthPhone] 检测到手机验证页面，尝试自动接码...`);
            const resolved = await resolvePhoneVerification(page);
            if (resolved) {
                console.log(`[OAuthPhone] 手机验证通过！`);
                return;
            }
        }
        throw new Error('手机验证失败');
    }
}

// ==================== 邮箱验证码获取 ====================

async function findVisibleOtpSelector(page, timeout = 30000) {
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
        await assertNotAddPhoneRequired(page);
        for (const selector of OTP_INPUT_SELECTORS) {
            const locator = page.locator(selector).first();
            try {
                if (await locator.isVisible({ timeout: 1000 })) {
                    // 检查是否为只读或禁用
                    const isReadonly = await locator.getAttribute('readonly') !== null;
                    const isDisabled = await locator.isDisabled({ timeout: 500 }).catch(() => false);
                    if (!isReadonly && !isDisabled) {
                        return selector;
                    }
                }
            } catch (_) {}
        }
        await page.waitForTimeout(500);
    }
    throw new Error('未找到可见的验证码输入框');
}

async function waitForOtpInputReady(page, email, timeout = 45000) {
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
        await assertNotAddPhoneRequired(page);
        
        // 检测 one-time code 页面
        if (await isOneTimeCodePage(page)) {
            console.warn('[OTP] 检测到 one-time code 页面');
        }
        
        const otpSelector = await findVisibleOtpSelector(page, 2000).catch(() => '');
        if (otpSelector) {
            return otpSelector;
        }
        
        await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(1000);
    }
    throw new Error('等待验证码输入框超时');
}

async function submitOtpWithRetry(page, email, maxAttempts = 5) {
    let lastCode = '';
    let lastOtpSelector = null;
    
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        // 获取验证码
        let code;
        try {
            // 第一次获取不排除任何验证码，之后排除上次获取的
            code = await wremailModule.fetchEmailCode({
                email: email,
                clientId: _emailCredentials.client_id,
                refreshToken: _emailCredentials.refresh_token,
                excludeCode: attempt === 1 ? '' : lastCode,
                maxRetries: attempt === 1 ? 30 : 36,
                interval: 5000
            });
        } catch (error) {
            console.error(`[OTP] 获取验证码失败: ${error.message}`);
            throw error;
        }
        lastCode = code;
        
        // 等待输入框
        const otpSelector = await waitForOtpInputReady(page, email, 45000);
        lastOtpSelector = otpSelector;
        
        console.log(`[OTP] 第 ${attempt} 次提交: ${code}`);
        await clearAndType(page, otpSelector, code);
        await sleep(Math.random() * 1000 + 500);
        await humanClick(page, 'button[type="submit"]');
        
        // 等待页面响应
        await page.waitForTimeout(3000);
        
        // 检查页面状态
        const currentUrl = page.url();
        const isOtpPage = await isOneTimeCodePage(page);
        const isPhonePage = await isAddPhoneRequiredPage(page);
        
        // 如果跳转到手机验证页面，处理手机验证
        if (isPhonePage) {
            console.log('[OTP] 检测到手机验证页面');
            const resolved = await resolvePhoneVerification(page);
            if (resolved) {
                console.log('[OTP] 手机验证通过！');
                return lastCode;
            }
        }
        
        // 如果不在 OTP 页面了（可能跳转到授权确认等），返回成功
        if (!isOtpPage) {
            console.log('[OTP] 已离开验证码页面，流程继续');
            return code;
        }
        
        // 还在 OTP 页面，检查验证码是否错误
        if (await isOtpIncorrect(page)) {
            console.warn(`[OTP] 验证码错误，等待新验证码...`);
        } else {
            // 验证码可能被接受了，等待看页面变化
            await page.waitForTimeout(2000);
            
            // 再次检查
            if (!await isOneTimeCodePage(page)) {
                console.log('[OTP] 验证码已接受，流程继续');
                return code;
            }
            
            // 检查是否出现超时错误页面
            if (await isTimeoutErrorPage(page)) {
                console.log('[OTP] 检测到超时错误页面，尝试重试...');
                const retryBtn = page.locator('button').filter({ hasText: /重试|try again/i }).first();
                if (await retryBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await retryBtn.click({ force: true });
                    await page.waitForTimeout(3000);
                    
                    // 点击重试后应该返回邮箱登录页面
                    console.log('[OTP] 点击重试，等待返回邮箱登录页面...');
                    await page.waitForTimeout(2000);
                    
                    // 检查是否回到了邮箱输入页面
                    const emailInput = page.locator('input[type="email"], input[name="email"], input[placeholder*="email" i]').first();
                    if (await emailInput.isVisible({ timeout: 10000 }).catch(() => false)) {
                        console.log('[OTP] 重新输入邮箱...');
                        await clearAndType(page, 'input[type="email"]', email);
                        await sleep(Math.random() * 1000 + 500);
                        await humanClick(page, 'button[type="submit"]');
                        await page.waitForTimeout(3000);
                        
                        // 继续循环，获取新的验证码
                        continue;
                    }
                }
            }
        }
    }
    
    throw new Error(`验证码重试超过 ${maxAttempts} 次`);
}

// ==================== Token 交换 ====================

/**
 * 使用 code 换取 Token
 */
async function exchangeToken(code, verifier, email, proxyValue = '') {
    console.log("[Step 3] 正在通过协议换取 Token...");
    
    const payload = {
        client_id: CONFIG.clientId,
        grant_type: "authorization_code",
        code: code,
        redirect_uri: CONFIG.redirectUri,
        code_verifier: verifier
    };

    try {
        const transportConfig = await proxyModule.buildAxiosTransportConfig(proxyValue);
        
        const resp = await axios.post(CONFIG.tokenEndpoint, payload, {
            headers: { 'Content-Type': 'application/json' },
            ...transportConfig
        });
        
        const data = resp.data;
        const decodedAccess = decodeJwt(data.access_token);
        const decodedId = decodeJwt(data.id_token);
        const authInfo = decodedAccess["https://api.openai.com/auth"] || {};
        
        const accountEntry = {
            name: email,
            platform: "openai",
            type: "oauth",
            credentials: {
                access_token: data.access_token,
                chatgpt_account_id: authInfo.chatgpt_account_id,
                chatgpt_user_id: authInfo.chatgpt_user_id,
                expires_at: Math.floor(Date.now() / 1000) + data.expires_in,
                expires_in: data.expires_in,
                organization_id: "",
                refresh_token: data.refresh_token
            },
            extra: {
                email: email,
                sub: decodedId.sub
            },
            concurrency: 10,
            priority: 1,
            rate_multiplier: 1,
            auto_pause_on_expired: true,
            plan_type: authInfo.chatgpt_plan_type || "plus"
        };

        const exportInfo = saveIndividualAccountJson(accountEntry, data);
        return { ...exportInfo, accessToken: data.access_token };

    } catch (err) {
        const errMsg = err.response ? JSON.stringify(err.response.data) : err.message;
        console.error("换取 Token 失败:", errMsg);
        
        if (errMsg.includes('account_deactivated') || errMsg.includes('account_deleted')) {
            const err = new Error('ACCOUNT_DEACTIVATED');
            err.code = 'ACCOUNT_DEACTIVATED';
            throw err;
        }
        throw err;
    }
}

// ==================== 协议文件导出 ====================

/**
 * 保存个人账户协议文件
 */
function saveIndividualAccountJson(entry, tokenBundle = {}) {
    const rootDir = path.join(__dirname, 'product_files');
    const sub2apiDir = path.join(rootDir, 'sub2api');
    const cpaDir = path.join(rootDir, 'cpa');
    fs.mkdirSync(sub2apiDir, { recursive: true });
    fs.mkdirSync(cpaDir, { recursive: true });

    // sub2api 格式
    const sub2apiWrapper = {
        exported_at: new Date().toISOString(),
        proxies: [],
        accounts: [entry]
    };
    const sub2apiFile = `${entry.name}.json`;
    const sub2apiPath = path.join(sub2apiDir, sub2apiFile);
    fs.writeFileSync(sub2apiPath, JSON.stringify(sub2apiWrapper, null, 2), 'utf-8');

    // CPA 格式
    const accountId = entry?.credentials?.chatgpt_account_id || '';
    const accessPayload = decodeJwt(tokenBundle.access_token);
    const cpaData = {
        type: 'codex',
        email: entry.name,
        expired: formatUtc8Timestamp(Number(accessPayload.exp || 0) * 1000),
        id_token: tokenBundle.id_token || '',
        account_id: accountId,
        access_token: tokenBundle.access_token || '',
        last_refresh: formatUtc8Timestamp(Date.now()),
        refresh_token: tokenBundle.refresh_token || ''
    };
    const cpaFile = `${entry.name}.json`;
    const cpaPath = path.join(cpaDir, cpaFile);
    fs.writeFileSync(cpaPath, JSON.stringify(cpaData, null, 2), 'utf-8');

    console.log(`\n[Success] sub2api 协议数据已导出至: ${sub2apiPath}`);
    console.log(`[Success] CPA 协议数据已导出至: ${cpaPath}`);
    
    return {
        filePath: sub2apiPath,
        fileName: sub2apiFile,
        sub2apiPath,
        sub2apiFile,
        cpaPath,
        cpaFile
    };
}

// ==================== 核心流程 ====================

/**
 * 完整的 OAuth 登录流程
 * 
 * @param {string} email - 邮箱地址
 * @param {Object} options - 选项
 * @param {Object} options.emailCredentials - 邮箱凭证 { client_id, refresh_token }
 * @param {string} options.proxyUrl - 代理 URL
 * @param {string} options.region - 地区 (US/JP等)
 * @returns {Promise<Object>} 登录结果
 */
async function runOAuthFlow(email, options = {}) {
    const {
        emailCredentials = {},
        proxyUrl = '',
        region = 'US'
    } = options;
    
    _emailCredentials = emailCredentials;
    _phoneVerificationAttempted = false;
    _callbackCode = null;
    _callbackResolve = null;
    
    console.log('='.repeat(60));
    console.log('[OAuth] 开始 OAuth 登录流程');
    console.log(`[OAuth] 邮箱: ${email}`);
    console.log(`[OAuth] 地区: ${region}`);
    console.log('='.repeat(60));
    
    let browser = null;
    let page = null;
    
    try {
        // 1. 启动回调服务器
        console.log('[Step 0] 启动回调服务器...');
        await startCallbackServer();
        
        // 2. 生成 PKCE
        const { verifier, challenge } = generatePKCE();
        const state = crypto.randomBytes(16).toString('hex');
        
        // 3. 构建 OAuth URL
        const authUrl = `${CONFIG.authEndpoint}?` +
            `client_id=${CONFIG.clientId}` +
            `&code_challenge=${challenge}` +
            `&code_challenge_method=S256` +
            `&codex_cli_simplified_flow=true` +
            `&id_token_add_organizations=true` +
            `&redirect_uri=${encodeURIComponent(CONFIG.redirectUri)}` +
            `&response_type=code` +
            `&scope=openid+profile+email+offline_access` +
            `&state=${state}`;
        
        // 4. 打开浏览器
        console.log('[Step 1] 打开浏览器...');
        
        // 解析代理
        let proxyFields = null;
        if (proxyUrl) {
            proxyFields = parseProxy(proxyUrl);
            console.log(`[Browser] 使用代理: ${proxyUrl}`);
        }
        
        // 使用 BrowserChannel 打开浏览器
        browser = await BrowserChannel.open({
            proxyUrl: proxyUrl,
            region: region,
            scope: 'openai',
            startUrl: authUrl,
            verifyProxy: false
        });
        
        page = await browser.getPage();
        console.log(`[Browser] 窗口已打开`);
        
        // 5. 导航到授权页
        console.log('[Step 1] 导航到授权页...');
        await page.goto(authUrl, { waitUntil: 'domcontentloaded' });
        await sleep(Math.random() * 2000 + 1000);
        
        // 6. 输入邮箱
        console.log('[Step 2] 输入邮箱...');
        await humanType(page, 'input[type="email"]', email);
        await sleep(Math.random() * 1000 + 500);
        await humanClick(page, 'button[type="submit"]');
        await sleep(Math.random() * 2000 + 1000);
        
        // 7. 获取并提交验证码
        console.log('[Step 3] 获取并提交验证码...');
        await submitOtpWithRetry(page, email, 5);
        await assertNotAddPhoneRequired(page);
        
        // 8. 确认授权
        console.log('[Step 4] 确认授权...');
        
        // 多次检查和点击授权按钮
        let authAttempts = 0;
        const maxAuthAttempts = 10;
        
        while (authAttempts < maxAuthAttempts) {
            authAttempts++;
            await page.waitForTimeout(2000);
            
            const currentUrl = page.url();
            
            // 如果已经到达 callback 页面
            if (currentUrl.includes('localhost:1455/auth/callback')) {
                console.log('[Step 4] 已到达 callback 页面');
                break;
            }
            
            // 检查手机验证页面
            if (await isAddPhoneRequiredPage(page)) {
                console.log('[Step 4] 检测到手机验证页面');
                const resolved = await resolvePhoneVerification(page);
                if (resolved) {
                    console.log('[Step 4] 手机验证通过');
                } else {
                    throw new Error('手机验证失败');
                }
            }
            
            // 检查 Codex 授权页面
            if (await isCodexAuthPage(page)) {
                console.log('[Step 4] Codex 授权页面已处理');
            }
            
            // 检查是否出现超时错误页面
            if (await isTimeoutErrorPage(page)) {
                console.log('[Step 4] 检测到超时错误页面，尝试返回邮箱登录页面...');
                const retryBtn = page.locator('button').filter({ hasText: /重试|try again/i }).first();
                if (await retryBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
                    await retryBtn.click({ force: true });
                    await page.waitForTimeout(2000);
                    
                    // 检查是否回到了邮箱输入页面
                    const emailInput = page.locator('input[type="email"], input[name="email"], input[placeholder*="email" i]').first();
                    if (await emailInput.isVisible({ timeout: 10000 }).catch(() => false)) {
                        console.log('[Step 4] 重新输入邮箱...');
                        await clearAndType(page, 'input[type="email"]', email);
                        await sleep(Math.random() * 1000 + 500);
                        await humanClick(page, 'button[type="submit"]');
                        await page.waitForTimeout(3000);
                        continue; // 继续循环
                    }
                }
            }
            
            // 查找并点击授权/继续按钮
            const continueBtn = page.locator('button[type="submit"]').filter({ hasText: /continue|authorize|allow|approve|sign in/i }).first();
            if (await continueBtn.isVisible({ timeout: 1000 }).catch(() => false)) {
                console.log(`[Step 4] 点击授权按钮 (第${authAttempts}次)`);
                await continueBtn.click({ force: true });
            }
            
            // 等待页面跳转或变化
            await page.waitForTimeout(1500);
        }
        
        // 检查是否到达 callback 页面
        let code = null;
        const finalUrl = page.url();
        
        if (finalUrl.includes('localhost:1455/auth/callback')) {
            console.log('[Step 4] 从 URL 获取 code');
            const urlObj = new URL(finalUrl);
            code = urlObj.searchParams.get('code');
        }
        
        // 9. 等待回调
        if (!code) {
            console.log('[Step 5] 等待 OAuth 回调...');
            
            if (_callbackCode) {
                code = _callbackCode;
            } else {
                code = await new Promise((resolve, reject) => {
                    const timeout = setTimeout(() => {
                        reject(new Error('等待回调超时（60秒）'));
                    }, 60000);
                    
                    _callbackResolve = (c) => {
                        clearTimeout(timeout);
                        resolve(c);
                    };
                    
                    // 备用：轮询检测
                    const checkInterval = setInterval(() => {
                        if (_callbackCode) {
                            clearTimeout(timeout);
                            clearInterval(checkInterval);
                            resolve(_callbackCode);
                        }
                    }, 500);
                });
            }
        }
        
        console.log(`[Step 5] 获取到 code: ${code.substring(0, 20)}...`);
        
        // 10. 交换 Token
        const result = await exchangeToken(code, verifier, email, proxyUrl);
        
        console.log('='.repeat(60));
        console.log('[OAuth] OAuth 登录成功！');
        console.log(`[OAuth] CPA 文件: ${result.cpaFile}`);
        console.log(`[OAuth] sub2api 文件: ${result.sub2apiFile}`);
        console.log('='.repeat(60));
        
        return {
            success: true,
            email,
            ...result
        };
        
    } catch (error) {
        console.error('='.repeat(60));
        console.error(`[OAuth] OAuth 登录失败: ${error.message}`);
        console.error('='.repeat(60));
        
        // 保存截图
        if (page) {
            try {
                const screenshotPath = path.join(__dirname, 'logs', `oauth_error_${Date.now()}.png`);
                await page.screenshot({ path: screenshotPath, fullPage: true });
                console.log(`[Error] 截图已保存: ${screenshotPath}`);
            } catch (_) {}
        }
        
        return {
            success: false,
            email,
            error: error.message,
            code: error.code
        };
        
    } finally {
        // 清理资源
        if (browser) {
            try {
                await browser.close();
            } catch (_) {}
        }
        await stopCallbackServer();
    }
}

// ==================== 导出 ====================

module.exports = {
    runOAuthFlow,
    saveIndividualAccountJson,
    CONFIG
};

// ==================== 直接运行 ====================

if (require.main === module) {
    require('dotenv').config();
    
    const email = process.argv[2] || 'test@example.com';
    const clientId = process.argv[3] || process.env.POOL_EMAIL_CLIENT_ID || '';
    const refreshToken = process.argv[4] || process.env.POOL_EMAIL_REFRESH_TOKEN || '';
    const proxyUrl = process.argv[5] || process.env.OPENAI_PROXY || '';
    
    if (!clientId || !refreshToken) {
        console.error('用法: node oauth-module.js <邮箱> [clientId] [refreshToken] [proxyUrl]');
        console.error('或设置环境变量: POOL_EMAIL_CLIENT_ID, POOL_EMAIL_REFRESH_TOKEN, OPENAI_PROXY');
        process.exit(1);
    }
    
    runOAuthFlow(email, {
        emailCredentials: { client_id: clientId, refresh_token: refreshToken },
        proxyUrl: proxyUrl,
        region: 'US'
    })
    .then((result) => {
        if (result.success) {
            console.log('\n结果:', JSON.stringify(result, null, 2));
            process.exit(0);
        } else {
            console.error('\n错误:', result.error);
            process.exit(1);
        }
    })
    .catch((error) => {
        console.error('致命错误:', error);
        process.exit(1);
    });
}

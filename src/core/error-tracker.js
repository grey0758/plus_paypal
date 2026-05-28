/**
 * 统一错误追踪和日志系统
 *
 * 功能:
 * - 统一的错误分类体系（BROWSER/NAVIGATE/OTP/CHECKOUT/API/DATA/CAPTCHA/SESSION）
 * - HTML 快照 + PNG 截图 双保存，HTML 存 HTML 子目录，PNG 存 error 子目录
 * - 结构化运行时日志（JSON 格式） + 控制台输出
 * - 错误保持机制（报错后保持浏览器窗口，延迟关闭，让 agent 可接入修复）
 * - 完整的页面状态分析（URL、title、cookies、localStorage、输入框可见性）
 * - 统一通过 paths.js 管理所有路径
 * - 数据库持久化（error_snapshots + operation_logs）
 */

const fs = require('fs');
const path = require('path');
const db = require('./db');
const paths = require('./paths');

// 确保目录存在
paths.initOutputDirs();

// ==================== 错误分类体系 ====================

const ErrorCategory = {
    BROWSER: 'BROWSER',       // 浏览器打开/连接/CDP 错误
    NAVIGATE: 'NAVIGATE',     // 页面导航错误
    OTP: 'OTP',               // 验证码错误
    CHECKOUT: 'CHECKOUT',     // Checkout/PayPal 错误
    API: 'API',               // API 请求错误
    DATA: 'DATA',             // 数据/Token 错误
    CAPTCHA: 'CAPTCHA',       // CAPTCHA/人机验证
    SESSION: 'SESSION',      // Session 错误
    PROXY: 'PROXY',           // 代理错误
    UNKNOWN: 'UNKNOWN'        // 未知错误
};

const ErrorSeverity = {
    FATAL: 'fatal',    // 致命错误，无法恢复，必须人工介入
    ERROR: 'error',    // 普通错误，可重试
    WARN: 'warn',      // 警告，不影响流程
    INFO: 'info'       // 信息
};

const ErrorCode = {
    // Browser errors
    BB_CONNECT_FAILED: ['BROWSER', 'BB_API 连接失败', 'FATAL'],
    BB_OPEN_FAILED: ['BROWSER', 'BB 窗口打开失败', 'FATAL'],
    BB_CDP_TIMEOUT: ['BROWSER', 'CDP 连接超时', 'FATAL'],
    BB_WINDOW_NOT_FOUND: ['BROWSER', '未找到指定窗口', 'FATAL'],
    BB_API_ERROR: ['BROWSER', 'BB API 返回错误', 'ERROR'],

    // Navigate errors
    NAV_TIMEOUT: ['NAVIGATE', '页面导航超时', 'ERROR'],
    NAV_NET_ERROR: ['NAVIGATE', '网络错误', 'ERROR'],
    NAV_BLOCKED: ['NAVIGATE', '页面被阻止', 'ERROR'],
    NAV_CAPTCHA: ['CAPTCHA', '页面出现 CAPTCHA', 'FATAL'],

    // OTP errors
    OTP_NOT_FOUND: ['OTP', '未找到验证码输入框', 'ERROR'],
    OTP_NOT_RECEIVED: ['OTP', '未收到验证码', 'ERROR'],
    OTP_INCORRECT: ['OTP', '验证码错误', 'ERROR'],
    OTP_TIMEOUT: ['OTP', '验证码超时', 'ERROR'],
    OTP_TOKEN_EXPIRED: ['OTP', '邮箱 Token 失效', 'FATAL'],

    // Checkout errors
    CHECKOUT_FAILED: ['CHECKOUT', 'Checkout 创建失败', 'ERROR'],
    CHECKOUT_URL_INVALID: ['CHECKOUT', 'Checkout URL 无效', 'ERROR'],
    PAYPAL_FAILED: ['CHECKOUT', 'PayPal 链接生成失败', 'ERROR'],

    // API errors
    API_SESSION_FAILED: ['API', 'Session API 请求失败', 'ERROR'],
    API_TOKEN_EXPIRED: ['API', 'Token 已过期', 'ERROR'],
    API_RATE_LIMIT: ['API', 'API 频率限制', 'WARN'],
    API_401: ['API', 'API 认证失败', 'FATAL'],
    API_403: ['API', 'API 权限不足', 'FATAL'],
    API_429: ['API', 'API 请求过于频繁', 'WARN'],
    API_5XX: ['API', 'API 服务器错误', 'WARN'],

    // Data errors
    DATA_EMAIL_NOT_FOUND: ['DATA', '邮箱未找到', 'ERROR'],
    DATA_TOKEN_MISSING: ['DATA', 'Token 缺失', 'ERROR'],
    DATA_SESSION_MISSING: ['DATA', 'Session 缺失', 'ERROR'],

    // CAPTCHA
    CAPTCHA_DETECTED: ['CAPTCHA', '检测到 CAPTCHA 验证', 'FATAL'],
    CAPTCHA_BLOCKED: ['CAPTCHA', 'IP/账号被封禁', 'FATAL'],

    // Session errors
    SESSION_NOT_FOUND: ['SESSION', 'Session 未找到', 'ERROR'],
    SESSION_EXPIRED: ['SESSION', 'Session 已过期', 'ERROR'],
    SESSION_LOGIN_FAILED: ['SESSION', '登录失败', 'ERROR'],

    // Proxy errors
    PROXY_FAILED: ['PROXY', '代理连接失败', 'ERROR'],
    PROXY_IP_MISMATCH: ['PROXY', '代理 IP 不匹配', 'ERROR'],

    // Unknown
    UNKNOWN: ['UNKNOWN', '未知错误', 'ERROR']
};

/**
 * 根据错误代码获取分类和严重级别
 */
function classifyError(errorCode) {
    const entry = ErrorCode[errorCode] || ErrorCode.UNKNOWN;
    return {
        category: entry[0],
        description: entry[1],
        severity: entry[2]
    };
}

/**
 * 根据错误信息自动分类
 */
function autoClassify(errorMessage) {
    const msg = (errorMessage || '').toLowerCase();
    if (msg.includes('bitbrowser') || msg.includes('54345') || msg.includes('connect') || msg.includes('ws')) {
        return ErrorCategory.BROWSER;
    }
    if (msg.includes('navigate') || msg.includes('timeout') || msg.includes('goto')) {
        return ErrorCategory.NAVIGATE;
    }
    if (msg.includes('otp') || msg.includes('code') || msg.includes('验证码')) {
        return ErrorCategory.OTP;
    }
    if (msg.includes('checkout') || msg.includes('paypal')) {
        return ErrorCategory.CHECKOUT;
    }
    if (msg.includes('api') || msg.includes('request') || msg.includes('http')) {
        return ErrorCategory.API;
    }
    if (msg.includes('token') || msg.includes('expired') || msg.includes('失效')) {
        return ErrorCategory.DATA;
    }
    if (msg.includes('captcha') || msg.includes('blocked') || msg.includes('验证')) {
        return ErrorCategory.CAPTCHA;
    }
    if (msg.includes('session') || msg.includes('login')) {
        return ErrorCategory.SESSION;
    }
    if (msg.includes('proxy') || msg.includes('代理')) {
        return ErrorCategory.PROXY;
    }
    return ErrorCategory.UNKNOWN;
}

// ==================== 结构化日志 ====================

let _logFile = null;
let _errorLogFile = null;
let _currentPrefix = 'app';

function setLogPrefix(prefix) {
    _currentPrefix = prefix;
}

function getLogFile() {
    if (!_logFile) {
        _logFile = paths.getRunLogPath(_currentPrefix);
    }
    return _logFile;
}

function getErrorLogFile() {
    if (!_errorLogFile) {
        _errorLogFile = paths.getErrorLogPath(_currentPrefix);
    }
    return _errorLogFile;
}

function log(level, tag, message, details = null) {
    const ts = new Date().toISOString();
    const entry = {
        ts,
        level,
        prefix: _currentPrefix,
        tag,
        message,
        ...(details ? { details } : {})
    };

    // 控制台输出
    const colorMap = { debug: '\x1b[36m', info: '\x1b[32m', warn: '\x1b[33m', error: '\x1b[31m' };
    const reset = '\x1b[0m';
    const color = colorMap[level] || '';
    const prefix = tag ? `[${tag}]` : '';
    console.log(`${color}[${ts.slice(11, 19)}] [${level.toUpperCase()}] ${prefix} ${message}${reset}`);

    // 文件日志
    try {
        const line = JSON.stringify(entry) + '\n';
        fs.appendFileSync(getLogFile(), line, 'utf-8');
    } catch (e) {
        console.warn('[ErrorTracker] 写入日志文件失败:', e.message);
    }
}

const logDebug = (tag, msg, details) => log('debug', tag, msg, details);
const logInfo = (tag, msg, details) => log('info', tag, msg, details);
const logWarn = (tag, msg, details) => log('warn', tag, msg, details);
const logError = (tag, msg, details) => log('error', tag, msg, details);

// ==================== 错误记录 ====================

const errorRecords = [];

function recordErrorData(code, message, context = {}) {
    const cls = classifyError(code);
    const entry = {
        id: Date.now(),
        code,
        category: cls.category,
        severity: cls.severity,
        description: cls.description,
        message,
        timestamp: new Date().toISOString(),
        ...context
    };
    errorRecords.push(entry);
    try {
        const existing = [];
        try { existing.push(...JSON.parse(fs.readFileSync(getErrorLogFile(), 'utf-8'))); } catch (_) {}
        existing.push(entry);
        fs.writeFileSync(getErrorLogFile(), JSON.stringify(existing, null, 2), 'utf-8');
    } catch (e) {
        console.warn('[ErrorTracker] 写入错误记录失败:', e.message);
    }
    return entry;
}

// ==================== 快照工具 ====================

async function saveHtmlSnapshot(sessionId, stepName, page, extraData = {}) {
    if (!page || page.isClosed()) {
        logWarn('ErrorTracker', '无法保存 HTML 快照: page 已关闭');
        return null;
    }

    try {
        const url = page.url();
        const title = await page.title().catch(() => '');
        const htmlContent = await page.content();
        const timestamp = new Date();

        const filepath = paths.getErrorHtmlPath(sessionId, stepName, timestamp);

        // 保存 HTML 文件
        fs.writeFileSync(filepath, htmlContent, 'utf-8');
        logInfo('Snapshot', `HTML 快照已保存: ${path.basename(filepath)}`, { sessionId, stepName, url });

        // 保存到数据库
        try {
            await db.saveErrorSnapshot(
                sessionId,
                stepName,
                extraData.errorMessage || 'HTML 快照',
                extraData.errorCode || null,
                htmlContent.substring(0, 500000),
                null,
                { url, pageTitle: title, ...extraData }
            );
        } catch (dbErr) {
            logWarn('ErrorTracker', `保存快照到数据库失败: ${dbErr.message}`);
        }

        return { filepath, url, title, size: htmlContent.length };
    } catch (error) {
        logError('ErrorTracker', `保存 HTML 快照失败: ${error.message}`);
        return null;
    }
}

async function saveScreenshot(sessionId, stepName, page, extraData = {}) {
    if (!page || page.isClosed()) {
        logWarn('ErrorTracker', '无法保存截图: page 已关闭');
        return null;
    }

    try {
        const url = page.url();
        const timestamp = new Date();
        const filepath = paths.getSnapshotPath(sessionId, stepName, 'png', timestamp);

        await page.screenshot({
            path: filepath,
            fullPage: true,
            timeout: 30000
        });

        logInfo('Snapshot', `截图已保存: ${path.basename(filepath)}`, { sessionId, stepName, url });

        return { filepath, url, size: fs.statSync(filepath).size };
    } catch (error) {
        logError('ErrorTracker', `保存截图失败: ${error.message}`);
        return null;
    }
}

/**
 * 保存错误快照：HTML + PNG 双保存，并记录数据库
 */
async function saveErrorSnapshot(sessionId, stepName, page, error, options = {}) {
    const {
        saveHtml = true,
        savePng = true,
        errorCode = null,
        email = null,
        userAgent = null
    } = options;

    const snapshotInfo = {};
    const screenshotInfo = {};

    if (saveHtml && page) {
        snapshotInfo.data = await saveHtmlSnapshot(sessionId, stepName, page, {
            errorMessage: error?.message,
            errorCode,
            email,
            userAgent
        });
    }

    if (savePng && page) {
        screenshotInfo.data = await saveScreenshot(sessionId, stepName, page, {
            errorMessage: error?.message,
            errorCode,
            email
        });
    }

    return { snapshotInfo: snapshotInfo.data, screenshotInfo: screenshotInfo.data };
}

// ==================== 页面状态分析 ====================

async function analyzePageState(page, step = 'analyze') {
    const result = {
        url: '',
        title: '',
        emailInputVisible: false,
        otpInputVisible: false,
        passwordInputVisible: false,
        loginButtonVisible: false,
        errorMessages: [],
        pageText: ''
    };

    if (!page || page.isClosed()) return result;

    try {
        result.url = page.url();
        result.title = await page.title().catch(() => '');

        const emailSelectors = ['input[type="email"]', 'input[name="email"]', 'input[placeholder*="email" i]', 'input[autocomplete="username"]'];
        const otpSelectors = ['input[autocomplete="one-time-code"]', 'input[inputmode="numeric"]', 'input[name="code"]', 'input[type="tel"]'];
        const passwordSelectors = ['input[type="password"]'];
        const buttonSelectors = ['button[type="submit"]', 'button:has-text("Continue")', 'button:has-text("Log in")', 'button:has-text("Next")'];

        for (const sel of emailSelectors) {
            try { if (await page.locator(sel).first().isVisible({ timeout: 500 })) { result.emailInputVisible = true; break; } } catch (_) {}
        }
        for (const sel of otpSelectors) {
            try { if (await page.locator(sel).first().isVisible({ timeout: 500 })) { result.otpInputVisible = true; break; } } catch (_) {}
        }
        for (const sel of passwordSelectors) {
            try { if (await page.locator(sel).first().isVisible({ timeout: 500 })) { result.passwordInputVisible = true; break; } } catch (_) {}
        }
        for (const sel of buttonSelectors) {
            try { if (await page.locator(sel).first().isVisible({ timeout: 500 })) { result.loginButtonVisible = true; break; } } catch (_) {}
        }

        result.pageText = (await page.textContent('body').catch(() => '')).slice(0, 300);

        const errorPatterns = [
            'too many requests', 'rate limit', 'access denied', 'forbidden',
            'blocked', 'captcha', 'verification failed', 'something went wrong',
            'try again later', 'invalid code', 'incorrect code', 'not recognized',
            'not found', 'already exists', 'sign up failed', 'signup failed'
        ];
        const lowerText = result.pageText.toLowerCase();
        for (const pat of errorPatterns) {
            if (lowerText.includes(pat)) result.errorMessages.push(pat);
        }

        logDebug('PageAnalyzer', `URL: ${result.url.slice(0, 80)} | email=${result.emailInputVisible} otp=${result.otpInputVisible} pwd=${result.passwordInputVisible} errors=${result.errorMessages.join(',')}`);
    } catch (e) {
        logWarn('PageAnalyzer', `分析失败: ${e.message}`);
    }

    return result;
}

// ==================== 完整错误处理 ====================

const _errorWindowStates = new Map();

/**
 * 完整的错误处理流程
 * @param {string} sessionId - 会话 ID
 * @param {string} stepName - 失败步骤名
 * @param {Error} error - 错误对象
 * @param {Page} page - Playwright Page 对象
 * @param {object} browserRef - 浏览器引用 { browser, windowId }，用于错误保持
 * @param {object} options - 配置选项
 */
async function handleError(sessionId, stepName, error, page, browserRef = null, options = {}) {
    const {
        saveHtml = true,
        savePng = true,
        errorCode = null,
        email = null,
        userAgent = null,
        keepWindowOpen = true,
        keepOpenMs = 30000
    } = options;

    const errorMessage = error?.message || String(error);
    const errorCategory = errorCode ? classifyError(errorCode).category : autoClassify(errorMessage);
    const errorSeverity = errorCode ? classifyError(errorCode).severity : ErrorSeverity.ERROR;

    logError(stepName, `❌ 错误 [${errorCategory}]: ${errorMessage}`, {
        sessionId, stepName, errorCode, category: errorCategory, severity: errorSeverity
    });

    // 记录结构化错误
    recordErrorData(errorCode || 'UNKNOWN', errorMessage, {
        sessionId,
        stepName,
        category: errorCategory,
        severity: errorSeverity,
        email,
        url: page?.url() || null
    });

    // 保存快照
    const snapshotResult = await saveErrorSnapshot(sessionId, stepName, page, error, {
        saveHtml,
        savePng,
        errorCode,
        email,
        userAgent
    });

    // 页面状态分析
    const pageState = await analyzePageState(page, stepName);

    // 保存到数据库
    try {
        const screenshotPath = snapshotResult.screenshotInfo?.filepath || null;
        const htmlContent = snapshotResult.snapshotInfo?.data ? fs.readFileSync(snapshotResult.snapshotInfo.filepath, 'utf-8').substring(0, 500000) : null;
        await db.saveErrorSnapshot(
            sessionId, stepName, errorMessage, errorCode || errorCategory,
            htmlContent, screenshotPath,
            {
                url: pageState.url,
                pageTitle: pageState.title,
                email,
                userAgent,
                cookies: page ? await page.context().cookies().catch(() => []) : [],
                localStorage: page ? await page.evaluate(() => {
                    const r = {};
                    try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); r[k] = localStorage.getItem(k); } } catch (_) {}
                    return r;
                }).catch(() => ({})) : {}
            }
        );
    } catch (e) {
        logWarn('ErrorTracker', `数据库记录失败: ${e.message}`);
    }

    // 错误保持机制：标记浏览器保持打开，不立即关闭
    if (keepWindowOpen && browserRef?.browser) {
        const state = {
            sessionId,
            stepName,
            errorMessage,
            errorCategory,
            errorSeverity,
            pageState,
            keepOpenUntil: Date.now() + keepOpenMs,
            fixed: false,
            fixedAt: null,
            fixedBy: null
        };
        _errorWindowStates.set(sessionId, state);

        if (browserRef.browser) {
            browserRef.browser._errorState = state;
            browserRef.browser.markError = () => {
                state.errorSeverity = ErrorSeverity.FATAL;
                state.keepOpenUntil = Date.now() + keepOpenMs;
            };
        }

        const severity = errorSeverity;
        if (severity === ErrorSeverity.FATAL) {
            logWarn('ErrorTracker', `🔴 FATAL 错误，浏览器窗口将保持 ${Math.round(keepOpenMs / 1000)}s，Agent 可接入修复`, {
                sessionId, windowId: browserRef.windowId, keepOpenMs
            });
        } else {
            logWarn('ErrorTracker', `⚠️  错误窗口保持 ${Math.round(keepOpenMs / 1000)}s`, {
                sessionId, windowId: browserRef.windowId
            });
        }
    }

    // 记录操作日志
    try {
        await db.logOperation('error', 'error-tracker', 'handleError', errorMessage, {
            sessionId,
            stepName,
            errorCode: errorCode || errorCategory,
            category: errorCategory,
            severity: errorSeverity,
            url: pageState.url,
            htmlFile: snapshotResult.snapshotInfo?.filepath,
            pngFile: snapshotResult.screenshotInfo?.filepath
        });
    } catch (e) {}

    return {
        error,
        errorMessage,
        errorCode,
        errorCategory,
        errorSeverity,
        snapshotResult,
        pageState,
        errorState: _errorWindowStates.get(sessionId)
    };
}

/**
 * 标记错误已被 agent 修复
 */
function markErrorFixed(sessionId, fixedBy = 'agent') {
    const state = _errorWindowStates.get(sessionId);
    if (state) {
        state.fixed = true;
        state.fixedAt = new Date().toISOString();
        state.fixedBy = fixedBy;
        logInfo('ErrorTracker', `✅ 错误已修复 [${sessionId}] by ${fixedBy}`);
    }
    return state;
}

/**
 * 获取错误状态
 */
function getErrorState(sessionId) {
    return _errorWindowStates.get(sessionId) || null;
}

/**
 * 检查浏览器是否应该保持打开（FATAL 错误时延长保持时间）
 */
function shouldKeepWindowOpen(sessionId) {
    const state = _errorWindowStates.get(sessionId);
    if (!state) return false;
    if (state.fixed) return false;
    return Date.now() < state.keepOpenUntil;
}

// ==================== 错误类 ====================

class LoginError extends Error {
    constructor(message, code = null, step = null, details = null) {
        super(message);
        this.name = 'LoginError';
        this.code = code;
        this.step = step;
        this.details = details;
        this.timestamp = new Date();
    }

    toJSON() {
        return {
            name: this.name,
            message: this.message,
            code: this.code,
            step: this.step,
            details: this.details,
            timestamp: this.timestamp.toISOString(),
            stack: this.stack
        };
    }
}

class CaptchaError extends LoginError {
    constructor(message, details = null) {
        super(message, 'CAPTCHA_DETECTED', 'captcha', details);
        this.name = 'CaptchaError';
    }
}

class TokenExpiredError extends LoginError {
    constructor(message, details = null) {
        super(message, 'API_TOKEN_EXPIRED', 'session', details);
        this.name = 'TokenExpiredError';
    }
}

class BrowserError extends LoginError {
    constructor(message, details = null) {
        super(message, 'BB_API_ERROR', 'browser', details);
        this.name = 'BrowserError';
    }
}

// ==================== 步骤日志记录器 ====================

class StepLogger {
    constructor(sessionId, dbModule) {
        this.sessionId = sessionId;
        this.db = dbModule;
        this.steps = [];
        this.currentStep = null;
    }

    async startStep(stepName, stepOrder, message = null) {
        const step = {
            name: stepName,
            order: stepOrder,
            status: 'running',
            startTime: Date.now(),
            message
        };

        this.currentStep = step;
        this.steps.push(step);
        logInfo('StepLogger', `▶️  开始步骤: ${stepName}`);

        try {
            await this.db.logLoginStep(this.sessionId, stepName, stepOrder, 'running', message);
        } catch (e) {
            logWarn('StepLogger', `记录步骤开始失败: ${e.message}`);
        }

        return step;
    }

    async completeStep(message = null, details = null) {
        if (!this.currentStep) return;
        this.currentStep.status = 'completed';
        this.currentStep.endTime = Date.now();
        this.currentStep.duration = this.currentStep.endTime - this.currentStep.startTime;
        this.currentStep.message = message;

        logInfo('StepLogger', `✅ 完成步骤: ${this.currentStep.name} (${this.currentStep.duration}ms)`);

        try {
            await this.db.updateStepStatus(this.sessionId, this.currentStep.name, 'completed', message, details);
        } catch (e) {
            logWarn('StepLogger', `记录步骤完成失败: ${e.message}`);
        }

        this.currentStep = null;
    }

    async failStep(message = null, error = null) {
        if (!this.currentStep) return;
        this.currentStep.status = 'failed';
        this.currentStep.endTime = Date.now();
        this.currentStep.duration = this.currentStep.endTime - this.currentStep.startTime;
        this.currentStep.message = message;
        this.currentStep.error = error;

        logError('StepLogger', `❌ 失败步骤: ${this.currentStep.name} (${this.currentStep.duration}ms) - ${message}`);

        try {
            await this.db.updateStepStatus(this.sessionId, this.currentStep.name, 'failed', message,
                error ? { error: error.message, code: error.code } : null);
        } catch (e) {
            logWarn('StepLogger', `记录步骤失败失败: ${e.message}`);
        }

        this.currentStep = null;
    }

    async skipStep(message = null) {
        if (!this.currentStep) return;
        this.currentStep.status = 'skipped';
        this.currentStep.endTime = Date.now();
        this.currentStep.duration = this.currentStep.endTime - this.currentStep.startTime;
        this.currentStep.message = message;

        logWarn('StepLogger', `⏭️  跳过步骤: ${this.currentStep.name}`);

        try {
            await this.db.updateStepStatus(this.sessionId, this.currentStep.name, 'skipped', message);
        } catch (e) {
            logWarn('StepLogger', `记录步骤跳过失败: ${e.message}`);
        }

        this.currentStep = null;
    }

    getSteps() { return this.steps; }
}

function createStepLogger(sessionId) {
    return new StepLogger(sessionId, db);
}

// ==================== 快照管理 ====================

function listSnapshots(limit = 50) {
    const allFiles = [];
    for (const dir of [paths.SNAPSHOTS_ERROR_DIR, paths.SNAPSHOTS_HTML_DIR]) {
        try {
            if (fs.existsSync(dir)) {
                const files = fs.readdirSync(dir)
                    .filter(f => f.endsWith('.html') || f.endsWith('.png'))
                    .map(f => {
                        const fp = path.join(dir, f);
                        const stats = fs.statSync(fp);
                        return { filename: f, filepath: fp, size: stats.size, createdAt: stats.birthtime, dir: path.basename(dir) };
                    });
                allFiles.push(...files);
            }
        } catch (_) {}
    }

    return allFiles
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, limit);
}

function readSnapshot(filename) {
    for (const dir of [paths.SNAPSHOTS_ERROR_DIR, paths.SNAPSHOTS_HTML_DIR]) {
        const fp = path.join(dir, filename);
        if (fs.existsSync(fp)) {
            return fs.readFileSync(fp, 'utf-8');
        }
    }
    return null;
}

function getRecentErrors(limit = 20) {
    try {
        if (!fs.existsSync(getErrorLogFile())) return [];
        const data = JSON.parse(fs.readFileSync(getErrorLogFile(), 'utf-8'));
        return Array.isArray(data) ? data.slice(-limit) : [];
    } catch (_) {
        return [];
    }
}

// ==================== 导出 ====================

module.exports = {
    // 错误分类
    ErrorCategory,
    ErrorSeverity,
    ErrorCode,
    classifyError,
    autoClassify,

    // 快照操作
    saveHtmlSnapshot,
    saveScreenshot,
    saveErrorSnapshot,

    // 页面分析
    analyzePageState,

    // 错误处理
    handleError,
    markErrorFixed,
    getErrorState,
    shouldKeepWindowOpen,

    // 结构化日志
    logDebug,
    logInfo,
    logWarn,
    logError,
    setLogPrefix,

    // 错误记录
    recordErrorData,
    getRecentErrors,

    // 错误类
    LoginError,
    CaptchaError,
    TokenExpiredError,
    BrowserError,

    // 步骤日志
    StepLogger,
    createStepLogger,

    // 快照管理
    listSnapshots,
    readSnapshot,

    // 常量
    SNAPSHOT_DIR: paths.SNAPSHOTS_DIR,
    SNAPSHOTS_ERROR_DIR: paths.SNAPSHOTS_ERROR_DIR,
    SNAPSHOTS_HTML_DIR: paths.SNAPSHOTS_HTML_DIR,
    LOGS_RUN_DIR: paths.LOGS_RUN_DIR,
    LOGS_ERROR_DIR: paths.LOGS_ERROR_DIR,
    LOGS_CDP_DIR: paths.LOGS_CDP_DIR
};

/**
 * 统一浏览器驱动模块
 *
 * 功能:
 * - 统一 bitbrowser-module（程序化创建）和 browser-pool（白名单模式）
 * - 双模式支持：programmatic（按需创建窗口）+ whitelist（使用预定义窗口）
 * - 错误保持机制：报错后保持浏览器窗口，延迟关闭，Agent 可重新接入修复
 * - 错误重试 + 指数退避
 * - 统一通过 error-tracker.js 处理错误和快照
 * - 统一通过 paths.js 管理路径
 *
 * 使用方式:
 *   const driver = require('./browser-driver');
 *
 *   // 方式1：程序化创建（自动代理注入）
 *   const { browser, page, windowId } = await driver.open({
 *     proxyUrl: 'http://host:port',
 *     region: 'US',
 *     scope: 'openai'
 *   });
 *
 *   // 方式2：白名单窗口（使用预定义窗口）
 *   const { browser, page, windowId } = await driver.openWhitelist({
 *     label: 'US'
 *   });
 *
 *   // 错误保持（Agent 可介入）
 *   await driver.markError(windowId, 'EMAIL_INPUT_NOT_FOUND');
 *   // 窗口将保持打开状态，直到 Agent 调用 fixAndContinue() 或超时
 *
 *   // 窗口关闭
 *   await driver.close(windowId);
 */

const axios = require('axios');
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const paths = require('../core/paths');
const errorTracker = require('../core/error-tracker');

// ==================== 常量 ====================

const API_URL = process.env.BITBROWSER_API_URL || 'http://127.0.0.1:54345';

const BROWSER_MODE = {
    PROGRAMMATIC: 'programmatic',
    WHITELIST: 'whitelist'
};

const WIN_PLATFORMS = ['Win32', 'Win32', 'Win32', 'Win64'];

const DEFAULT_HEADFUL = process.env.HEADFUL === '1';

const DEFAULT_VIEWPORT = {
    width: parseInt(process.env.BROWSER_WIDTH || '1280', 10),
    height: parseInt(process.env.BROWSER_HEIGHT || '800', 10)
};

// 错误保持时间（毫秒）
const ERROR_KEEP_MS = parseInt(process.env.BROWSER_ERROR_KEEP_MS || '60000', 10); // 默认60s

// ==================== 状态管理 ====================

const _browserStates = new Map();

function getState(windowId) {
    return _browserStates.get(String(windowId));
}

function setState(windowId, state) {
    _browserStates.set(String(windowId), { ..._browserStates.get(String(windowId)), ...state });
}

function removeState(windowId) {
    _browserStates.delete(String(windowId));
}

// ==================== API 封装（带重试） ====================

async function apiPost(apiPath, body = {}, options = {}) {
    const { retries = 3, retryDelay = 2000 } = options;
    let lastError;

    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const response = await axios.post(`${API_URL}${apiPath}`, body, {
                headers: { 'Content-Type': 'application/json' },
                timeout: 90000,
                proxy: false
            });

            const data = response.data;
            if (data && data.success === false) {
                throw new Error(`BitBrowser API [${apiPath}]: ${data.msg || JSON.stringify(data)}`);
            }
            return data;
        } catch (error) {
            lastError = error;

            if (error.code === 'ECONNREFUSED') {
                throw new Error(`BitBrowser 连接被拒绝，请确保 BitBrowser 已启动`);
            }

            if (attempt < retries) {
                const delay = retryDelay * attempt;
                errorTracker.logWarn('BrowserDriver', `API [${apiPath}] 失败 (${attempt}/${retries}): ${error.message}，${delay}ms 后重试...`);
                await new Promise(r => setTimeout(r, delay));
            }
        }
    }

    throw lastError;
}

// ==================== 代理解析 ====================

function parseProxy(proxyUrl) {
    if (!proxyUrl) return { proxyMethod: 2, proxyType: 'noproxy', host: '', port: 0, proxyUserName: '', proxyPassword: '' };

    const trimmed = String(proxyUrl).trim();

    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d+$/.test(trimmed)) {
        const [host, port] = trimmed.split(':');
        return { proxyMethod: 2, proxyType: 'http', host, port: parseInt(port, 10), proxyUserName: '', proxyPassword: '' };
    }

    try {
        const u = new URL(trimmed);
        const scheme = u.protocol.replace(':', '').toLowerCase();
        const type = scheme === 'https' ? 'socks5' : (['http', 'socks5'].includes(scheme) ? scheme : 'socks5');
        return {
            proxyMethod: 2,
            proxyType: type,
            host: u.hostname,
            port: parseInt(u.port || (scheme === 'https' ? '443' : '1080'), 10),
            proxyUserName: u.username ? decodeURIComponent(u.username) : '',
            proxyPassword: u.password ? decodeURIComponent(u.password) : ''
        };
    } catch (e) {
        errorTracker.logWarn('BrowserDriver', `代理格式解析失败: ${trimmed}`);
        return { proxyMethod: 2, proxyType: 'noproxy', host: '', port: 0, proxyUserName: '', proxyPassword: '' };
    }
}

// ==================== 白名单管理 ====================

const WHITELIST_FILE = path.join(__dirname, '..', '..', 'archive', 'browser-whitelist.json');

let _whitelistPatterns = null;
let _proxyEnabledPatterns = null;

function loadWhitelist() {
    if (_whitelistPatterns) return _whitelistPatterns;
    try {
        const raw = fs.readFileSync(WHITELIST_FILE, 'utf-8');
        const cleaned = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
        const cfg = JSON.parse(cleaned);
        _whitelistPatterns = cfg.allowedPatterns || ['us-ydy001', 'us-ydy002', 'jp-ydy001'];
        _proxyEnabledPatterns = cfg.proxyEnabled || ['jp-ydy001', 'us-ydy001'];
        errorTracker.logInfo('BrowserDriver', `白名单已加载 (${_whitelistPatterns.length}): ${_whitelistPatterns.join(', ')}`);
        errorTracker.logInfo('BrowserDriver', `代理注入窗口: ${_proxyEnabledPatterns.join(', ')}`);
    } catch (e) {
        _whitelistPatterns = ['us-ydy001', 'us-ydy002', 'jp-ydy001'];
        _proxyEnabledPatterns = ['jp-ydy001', 'us-ydy001'];
    }
    return _whitelistPatterns;
}

function isProxyEnabledWindow(name) {
    if (!name || !_proxyEnabledPatterns) return false;
    return _proxyEnabledPatterns.some(p => name.toLowerCase().includes(p.toLowerCase()));
}

function isAllowedWindow(name) {
    if (!name) return false;
    return loadWhitelist().some(p => name.toLowerCase().includes(p.toLowerCase()));
}

// ==================== 窗口列表 ====================

async function listWindows() {
    try {
        const res = await apiPost('/browser/list', { page: 0, pageSize: 200 });
        return res?.data?.list || [];
    } catch (e) {
        errorTracker.logWarn('BrowserDriver', `获取窗口列表失败: ${e.message}`);
        return [];
    }
}

// ==================== 程序化模式：创建并打开窗口 ====================

async function createAndOpenWindow(proxyFields = {}, options = {}) {
    const workerId = options.workerId || process.env.WORKER_ID || '';
    const windowName = `${workerId ? `${workerId}-` : ''}bb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const winPlatform = WIN_PLATFORMS[Math.floor(Math.random() * WIN_PLATFORMS.length)];

    const createBody = {
        name: windowName,
        platform: options.platform || 'https://chatgpt.com',
        platformIcon: options.platformIcon || 'chatgpt',
        url: options.startUrl || '',
        remark: options.remark || 'browser-driver',
        proxyMethod: proxyFields.proxyMethod ?? 2,
        proxyType: proxyFields.proxyType || 'noproxy',
        host: proxyFields.host || '',
        port: proxyFields.port || 0,
        proxyUserName: proxyFields.proxyUserName || '',
        proxyPassword: proxyFields.proxyPassword || '',
        browserFingerPrint: {
            ostype: 'PC',
            os: winPlatform,
            isIpCreateTimeZone: true,
            isIpCreatePosition: true,
            isIpCreateLanguage: true,
            webRTC: '0',
            isRandomFinger: true,
            webgl: '2',
            audio: '2',
            canvas: '2',
            clientRects: '2',
            deviceMemory: '2',
            hardwareConcurrency: '2'
        },
        workbench: 'disable',
        clearCookiesBeforeLaunch: true,
        stopWhileNetError: false
    };

    const groupId = process.env.BITBROWSER_GROUP_ID || '';
    if (groupId) createBody.groupId = groupId;

    errorTracker.logInfo('BrowserDriver', `创建窗口: ${windowName}`);
    const createRes = await apiPost('/browser/update', createBody);
    const windowId = createRes?.data?.id;

    if (!windowId) {
        throw new Error(`创建窗口失败: ${JSON.stringify(createRes)}`);
    }
    errorTracker.logInfo('BrowserDriver', `窗口已创建 id=${windowId}`);

    errorTracker.logInfo('BrowserDriver', `打开窗口 id=${windowId}`);
    const openRes = await apiPost('/browser/open', { id: windowId });
    const wsUrl = openRes?.data?.ws;

    if (!wsUrl) {
        await apiPost('/browser/delete/ids', { ids: [windowId] }).catch(() => {});
        throw new Error(`打开窗口失败: ${JSON.stringify(openRes)}`);
    }

    return { id: windowId, ws: wsUrl, driver: openRes?.data?.driver || '', name: windowName };
}

async function getFreshWsUrl(windowId) {
    try {
        const res = await apiPost('/browser/open', { id: windowId });
        return res?.data?.ws || null;
    } catch (_) { return null; }
}

async function pingWsUrl(wsUrl, timeoutMs = 5000) {
    return new Promise((resolve) => {
        const wsUrlObj = new URL(wsUrl);
        const httpUrl = `http://${wsUrlObj.host}/json`;
        const controller = new AbortController();
        const t = setTimeout(() => { controller.abort(); resolve(false); }, timeoutMs);
        import('http').then(({ get }) => {
            const req = get(httpUrl, { signal: controller.signal }, (res) => {
                clearTimeout(t);
                resolve(res.statusCode >= 200 && res.statusCode < 400);
            });
            req.on('error', () => { clearTimeout(t); resolve(false); });
            req.on('timeout', () => { req.destroy(); clearTimeout(t); resolve(false); });
        }).catch(() => {
            clearTimeout(t);
            resolve(false);
        });
    });
}

// ==================== 白名单模式：查找并打开窗口 ====================

async function findWhitelistWindow(label) {
    const wins = await listWindows();
    const lower = label.toLowerCase();

    // MAIL 标签特殊处理
    if (lower === 'mail') {
        const mailWin = wins.find(w => w.name && w.name.toLowerCase().includes('us-ydy002'));
        if (mailWin) return mailWin;
        const fallback = wins.find(w => w.name && w.name.toLowerCase().includes('ydy002'));
        if (fallback) return fallback;
        return null;
    }

    // US/JP: 优先同时匹配 label + 白名单 pattern
    for (const p of loadWhitelist()) {
        const match = wins.find(w =>
            w.name && w.name.toLowerCase().includes(lower) &&
            w.name.toLowerCase().includes(p.toLowerCase())
        );
        if (match) return match;
    }

    // 兜底：任意包含 label 的白名单窗口
    return wins.find(w => w.name && isAllowedWindow(w.name) && w.name.toLowerCase().includes(lower)) || null;
}

async function openWhitelistWindow(label) {
    const allowedPatterns = loadWhitelist();
    const wins = await listWindows();

    // MAIL 标签特殊处理
    if (label.toLowerCase() === 'mail') {
        const candidates = wins.filter(w => {
            if (w.isDelete || Number(w.status) === 1) return false;
            return w.name && (w.name.toLowerCase().includes('us-ydy002') || w.name.toLowerCase().includes('ydy002'));
        });
        if (candidates.length === 0) {
            throw new Error(`未找到 mail 白名单窗口。请启动: us-ydy002`);
        }
        return candidates[0];
    }

    // 收集所有匹配的候选窗口（按白名单优先级排序）
    const lower = label.toLowerCase();
    const candidates = [];
    for (const p of allowedPatterns) {
        const match = wins.find(w =>
            !w.isDelete &&
            w.name &&
            w.name.toLowerCase().includes(lower) &&
            w.name.toLowerCase().includes(p.toLowerCase())
        );
        if (match) candidates.push(match);
    }
    if (candidates.length === 0) {
        const fallback = wins.find(w =>
            !w.isDelete && w.name && isAllowedWindow(w.name) && w.name.toLowerCase().includes(lower)
        );
        if (fallback) candidates.push(fallback);
    }

    if (candidates.length === 0) {
        const expected = allowedPatterns.filter(p => p.toLowerCase().startsWith(lower));
        throw new Error(`未找到 ${label} 白名单窗口。请启动: ${expected.join(', ') || allowedPatterns.join(', ')}`);
    }

    // 逐个尝试候选窗口
    let lastError = null;
    for (let i = 0; i < candidates.length; i++) {
        const win = candidates[i];
        try {
            return await _openSingleWhitelistWindow(win);
        } catch (e) {
            lastError = e;
            errorTracker.logWarn('BrowserDriver', `窗口 ${win.name} (${win.id}) 打开失败: ${e.message}，尝试下一个...`);
        }
    }

    throw new Error(`所有白名单窗口均失败: ${lastError?.message}`);
}

async function _openSingleWhitelistWindow(win) {
    if (win.status === 1) {
        errorTracker.logInfo('BrowserDriver', `窗口 ${win.name} 已打开，先关闭...`);
        await apiPost('/browser/close', { id: win.id });
        await new Promise(r => setTimeout(r, 3000));
    }

    async function openWithRetry(windowId, maxWaitMs = 120000) {
        const start = Date.now();
        while (Date.now() - start < maxWaitMs) {
            try {
                return await apiPost('/browser/open', { id: windowId });
            } catch (e) {
                if (e.message.includes('正在打开') || e.message.includes('browser is opening')) {
                    errorTracker.logWarn('BrowserDriver', `窗口 ${windowId} 被锁定，等待释放...`);
                    let stableMs = 0;
                    while (Date.now() - start < maxWaitMs) {
                        await new Promise(r => setTimeout(r, 3000));
                        const wins = await listWindows();
                        const cur = (wins?.data?.list || wins).find(w => w.id === windowId);
                        if (!cur || cur.status !== 1) {
                            if (stableMs === 0) {
                                stableMs = Date.now();
                                errorTracker.logInfo('BrowserDriver', `窗口已停止 (status=${cur?.status})，等待内部锁释放...`);
                            } else if (Date.now() - stableMs >= 5000) {
                                errorTracker.logInfo('BrowserDriver', `窗口内部锁已释放，清理并重试...`);
                                break;
                            }
                        } else {
                            stableMs = 0;
                        }
                    }
                    // 主动关闭，强制 BitBrowser 释放内部锁
                    try {
                        await apiPost('/browser/close', { id: windowId });
                    } catch (closeErr) {
                        if (closeErr.message.includes('正在打开')) {
                            throw new Error(`窗口 ${windowId} 内部死锁（close 也被锁定）`);
                        }
                    }
                    await new Promise(r => setTimeout(r, 2000));
                } else {
                    throw e;
                }
            }
        }
        throw new Error(`窗口 ${windowId} 打开超时 (${maxWaitMs / 1000}s)`);
    }

    let openRes;
    try {
        openRes = await openWithRetry(win.id);
    } catch (e) {
        throw new Error(`窗口 ${win.id} 打开失败: ${e.message}`);
    }
    const wsUrl = openRes?.data?.ws;
    if (!wsUrl) throw new Error(`无法获取 WS URL: ${JSON.stringify(openRes)}`);

    await new Promise(r => setTimeout(r, 5000));
    let wsPingRetries = 0;
    const maxWsPingRetries = 20;
    while (wsPingRetries < maxWsPingRetries) {
        const wins = await listWindows();
        const cur = (wins?.data?.list || wins).find(w => w.id === win.id);
        if (cur?.status === 1) {
            const wsOk = await pingWsUrl(wsUrl, 5000);
            if (wsOk) {
                errorTracker.logInfo('BrowserDriver', `WS URL ping 成功`);
                break;
            }
            errorTracker.logWarn('BrowserDriver', `WS URL ping 失败 (${wsPingRetries + 1}/${maxWsPingRetries})，等待...`);
        }
        await new Promise(r => setTimeout(r, 5000));
        wsPingRetries++;
        if (wsPingRetries >= maxWsPingRetries) {
            errorTracker.logWarn('BrowserDriver', `WS ping 超时，尝试刷新 WS URL...`);
            try {
                const newRes = await apiPost('/browser/open', { id: win.id });
                const newWs = newRes?.data?.ws;
                if (newWs && newWs !== wsUrl) {
                    wsUrl = newWs;
                    errorTracker.logInfo('BrowserDriver', `已更新 WS URL`);
                }
            } catch (_) {}
        }
    }

    return { id: win.id, ws: wsUrl, name: win.name, proxy: win.host && win.port ? `${win.host}:${win.port}` : null, proxyEnabled: isProxyEnabledWindow(win.name) };
}

// ==================== CDP 连接 ====================

async function connectCDP(wsUrl, windowId, options = {}) {
    const { timeoutMs = 90000, maxRetries = 3 } = options;

    let browser;
    let lastError;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            browser = await new Promise((resolve, reject) => {
                const t = setTimeout(() => reject(new Error(`CDP 连接超时 ${timeoutMs / 1000}s`)), timeoutMs);
                chromium.connectOverCDP(wsUrl).then(b => {
                    clearTimeout(t);
                    resolve(b);
                }).catch(reject);
            });
            break;
        } catch (e) {
            lastError = e;
            const isWsError = /ECONNREFUSED|WebSocket|1006|ENOTFOUND/i.test(e.message);
            if (isWsError && attempt < maxRetries) {
                const waitMs = 5000 * attempt;
                errorTracker.logWarn('BrowserDriver', `CDP 连接失败 (${attempt}/${maxRetries}): ${e.message}，等待 ${waitMs / 1000}s 后重试...`);
                await new Promise(r => setTimeout(r, waitMs));
                // 重新获取最新的 WS URL（避免使用过期的 URL）
                try {
                    const wins = await listWindows();
                    const cur = wins.find(w => w.id === windowId);
                    if (cur) {
                        const newWs = await getFreshWsUrl(windowId);
                        if (newWs) {
                            wsUrl = newWs;
                            errorTracker.logInfo('BrowserDriver', `已刷新 WS URL: ${wsUrl.slice(0, 50)}...`);
                        }
                    }
                } catch (_) {}
                continue;
            }
            throw new Error(`CDP 连接失败: ${e.message}`);
        }
    }

    browser.windowId = windowId;

    // 清理多余标签页，创建干净的 context 和 page
    try {
        const contexts = browser.contexts();
        if (contexts.length > 0) {
            const ctx = contexts[0];
            const pages = await ctx.pages();
            for (const p of pages.slice(1)) await p.close().catch(() => {});
            if (pages.length > 0) {
                await pages[0].goto('about:blank', { waitUntil: 'commit', timeout: 5000 }).catch(() => {});
            }
        }
    } catch (_) {}

    const ctx = browser.contexts()[0] || await browser.newContext({ viewport: DEFAULT_VIEWPORT });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);

    // 字体请求拦截（不破坏 OAuth 流程）
    await ctx.route('**/*.{woff,woff2,ttf,otf}', r => r.abort().catch(() => {}));

    return { browser, page, ctx };
}

// ==================== 窗口关闭 ====================

async function closeAndDeleteWindow(windowId, forceDelete = false) {
    if (!windowId) return;

    const state = getState(windowId);
    const shouldDelete = forceDelete || state?.mode === BROWSER_MODE.PROGRAMMATIC;

    // 直接关闭 Playwright CDP 连接（不使用包装后的 b.close，避免递归）
    try {
        if (state?.browser?._rawBrowser) {
            try { await state.browser._rawBrowser.close().catch(() => {}); } catch (_) {}
        } else if (state?.browser) {
            try { await state.browser.disconnect().catch(() => {}); } catch (_) {}
        }
    } catch (_) {}

    try {
        await apiPost('/browser/close', { id: windowId });
        errorTracker.logInfo('BrowserDriver', `窗口已关闭 id=${windowId}`);
    } catch (e) {
        errorTracker.logWarn('BrowserDriver', `关闭窗口失败 id=${windowId}: ${e.message}`);
    }

    if (shouldDelete) {
        await new Promise(r => setTimeout(r, 1500));
        try {
            await apiPost('/browser/delete/ids', { ids: [windowId] });
            errorTracker.logInfo('BrowserDriver', `窗口已删除 id=${windowId}`);
        } catch (e) {
            errorTracker.logWarn('BrowserDriver', `删除窗口失败 id=${windowId}: ${e.message}`);
        }
    }

    removeState(windowId);
}

// ==================== 核心：打开浏览器（双模式） ====================

let _openMutex = null;

async function acquireOpenMutex(timeoutMs = 30000) {
    const start = Date.now();
    while (_openMutex) {
        if (Date.now() - start > timeoutMs) throw new Error('获取窗口互斥锁超时');
        await new Promise(r => setTimeout(r, 100));
    }
    _openMutex = true;
}

function releaseOpenMutex() { _openMutex = null; }

/**
 * 打开浏览器（程序化模式，自动代理注入）
 */
async function open(options = {}) {
    const {
        proxyUrl = '',
        region = 'US',
        scope = 'openai',
        startUrl = '',
        workerId = '',
        remark = '',
        mode = BROWSER_MODE.PROGRAMMATIC
    } = options;

    await acquireOpenMutex();
    let win = null;
    let browser = null;

    try {
        let wsUrl;
        let windowId;
        let windowName;
        let proxy = null;

        if (mode === BROWSER_MODE.WHITELIST) {
            // 白名单模式：只使用预定义窗口，不自动注入代理
            // 代理注入由 BitBrowser 预配置的绑定规则自动处理（jp-ydy001 / us-ydy001）
            // 不在本系统中管理代理
            const label = options.label || region;
            win = await openWhitelistWindow(label);
            wsUrl = win.ws;
            windowId = win.id;
            windowName = win.name;
            proxy = win.proxyEnabled ? (win.proxy || null) : null;
        } else {
            // 程序化模式
            const proxyFields = parseProxy(proxyUrl);
            const needsProxy = Boolean(proxyFields.host);

            if (needsProxy) {
                errorTracker.logInfo('BrowserDriver', `强制新建窗口（代理 ${proxyFields.host}:${proxyFields.port}）`);
            }

            // 清理旧的同名窗口
            const wins = await listWindows();
            const myRunning = wins.filter(w => {
                if (w.isDelete || Number(w.status) !== 1) return false;
                const name = w.name || '';
                if (workerId && name.startsWith(`${workerId}-`)) return true;
                if (remark && name.includes(remark)) return true;
                if (!workerId && !remark && name.startsWith('bb-')) return true;
                return false;
            });

            if (myRunning.length > 0) {
                errorTracker.logInfo('BrowserDriver', `清理 ${myRunning.length} 个旧窗口...`);
                for (const w of myRunning) {
                    try { await apiPost('/browser/close', { id: w.id }); } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 2000));
                for (const w of myRunning) {
                    try { await apiPost('/browser/delete/ids', { ids: [w.id] }); } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 1000));
            }

            win = await createAndOpenWindow(proxyFields, { workerId, remark, startUrl });
            wsUrl = win.ws;
            windowId = win.id;
            windowName = win.name;
            proxy = proxyFields.host ? `${proxyFields.host}:${proxyFields.port}` : null;
        }

        errorTracker.logInfo('BrowserDriver', `窗口已打开 id=${windowId} ws=${wsUrl.slice(0, 50)}...`);

        const { browser: b, page, ctx } = await connectCDP(wsUrl, windowId);

        // 设置语言
        try {
            await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-US,en;q=0.9' });
            const cdpSession = await ctx.newCDPSession(page);
            await cdpSession.send('Page.addScriptToEvaluateOnDocumentCreation', {
                script: `Object.defineProperty(navigator, 'language', {get: () => 'en-US'}); Object.defineProperty(navigator, 'languages', {get: () => ['en-US', 'en']});`
            }).catch(() => {});
        } catch (e) {
            errorTracker.logWarn('BrowserDriver', `设置语言失败: ${e.message}`);
        }

        // 保存状态
        setState(windowId, {
            mode,
            windowName,
            proxy,
            region,
            scope,
            browser: b,
            page,
            ctx,
            openedAt: Date.now(),
            errorState: null,
            fixed: false
        });

        b.windowId = windowId;
        b.windowName = windowName;
        b.windowMode = mode;
        b._rawBrowser = browser; // 保存原始 CDP browser 引用，避免递归

        // 包装 close 方法：支持错误保持（幂等，防止递归）
        let _isClosing = false;
        const rawClose = b.close.bind(b);
        b.close = async () => {
            if (_isClosing) return;
            _isClosing = true;
            const st = getState(windowId);
            if (st?.errorState && !st.fixed) {
                const keepMs = st.errorState.keepMs || ERROR_KEEP_MS;
                const waitTime = Math.max(0, st.errorState.keepUntil - Date.now());
                if (waitTime > 0) {
                    errorTracker.logInfo('BrowserDriver', `错误保持中，等待 ${Math.ceil(waitTime / 1000)}s...`);
                    await new Promise(r => setTimeout(r, waitTime));
                }
            }
            await closeAndDeleteWindow(windowId);
        };

        // 包装 markError 方法
        b.markError = (errorState = {}) => {
            const st = getState(windowId);
            if (st) {
                st.errorState = {
                    keepUntil: Date.now() + (errorState.keepMs || ERROR_KEEP_MS),
                    keepMs: errorState.keepMs || ERROR_KEEP_MS,
                    severity: errorState.severity || 'error',
                    stepName: errorState.stepName || 'unknown',
                    errorMessage: errorState.errorMessage || '',
                    fixed: false
                };
                errorTracker.logWarn('BrowserDriver', `🔴 错误保持机制已激活 id=${windowId}，${Math.round((errorState.keepMs || ERROR_KEEP_MS) / 1000)}s 后关闭`);
            }
        };

        b.fixAndContinue = () => {
            const st = getState(windowId);
            if (st) {
                st.fixed = true;
                st.errorState = null;
                errorTracker.logInfo('BrowserDriver', `✅ Agent 已修复错误，窗口 id=${windowId} 可继续使用`);
            }
        };

        // 导航到起始 URL
        if (startUrl) {
            try {
                await page.goto(startUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
                await new Promise(r => setTimeout(r, 3000));
            } catch (e) {
                errorTracker.logWarn('BrowserDriver', `初始导航: ${e.message}`);
            }
        }

        errorTracker.logInfo('BrowserDriver', `就绪 id=${windowId} proxy=${proxy || '(无代理)'}`);

        return { browser: b, page, ctx, windowId, windowName, mode, proxy };
    } finally {
        releaseOpenMutex();
    }
}

// ==================== 快捷方法 ====================

async function openProgrammatic(options = {}) {
    return open({ ...options, mode: BROWSER_MODE.PROGRAMMATIC });
}

async function openWhitelist(label, options = {}) {
    return open({ ...options, label, mode: BROWSER_MODE.WHITELIST });
}

// ==================== 窗口管理 ====================

async function close(windowId, forceDelete = false) {
    await closeAndDeleteWindow(windowId, forceDelete);
}

async function refreshFingerprint(windowId) {
    try {
        await apiPost('/browser/fingerprint/random', { browserId: windowId });
        errorTracker.logInfo('BrowserDriver', `指纹已刷新 id=${windowId}`);
        return true;
    } catch (e) {
        errorTracker.logWarn('BrowserDriver', `刷新指纹失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

async function clearCache(windowId) {
    try {
        await apiPost('/browser/cache/clear', { ids: [windowId] });
        errorTracker.logInfo('BrowserDriver', `缓存已清理 id=${windowId}`);
        return true;
    } catch (e) {
        errorTracker.logWarn('BrowserDriver', `清理缓存失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

async function resetBrowser(windowId) {
    const st = getState(windowId);
    if (!st) return false;

    let ok = true;
    await refreshFingerprint(windowId);
    await clearCache(windowId);

    if (st.page) {
        try {
            const newPage = await st.ctx.newPage();
            await newPage.goto('about:blank', { timeout: 5000 }).catch(() => {});
            await st.page.close().catch(() => {});
            setState(windowId, { page: newPage });
            errorTracker.logInfo('BrowserDriver', `页面已重置 id=${windowId}`);
        } catch (e) {
            errorTracker.logWarn('BrowserDriver', `重置页面失败: ${e.message}`);
            ok = false;
        }
    }

    return ok;
}

// ==================== 错误保持 ====================

/**
 * 标记窗口进入错误保持状态（Agent 可接入修复）
 * @param {string} windowId - 窗口 ID
 * @param {object} errorState - 错误状态
 */
function markError(windowId, errorState = {}) {
    const st = getState(windowId);
    if (st) {
        st.errorState = {
            keepUntil: Date.now() + (errorState.keepMs || ERROR_KEEP_MS),
            keepMs: errorState.keepMs || ERROR_KEEP_MS,
            severity: errorState.severity || 'error',
            stepName: errorState.stepName || 'unknown',
            errorMessage: errorState.errorMessage || '',
            fixed: false,
            activatedAt: new Date().toISOString()
        };
        if (st.browser) {
            st.browser._errorState = st.errorState;
        }
        errorTracker.logWarn('BrowserDriver', `🔴 错误保持激活 id=${windowId}，窗口将保持 ${Math.round((errorState.keepMs || ERROR_KEEP_MS) / 1000)}s`);
    }
}

/**
 * 获取窗口错误状态
 */
function getErrorState(windowId) {
    const st = getState(windowId);
    return st?.errorState || null;
}

/**
 * 检查窗口是否处于错误保持状态
 */
function isErrorKept(windowId) {
    const st = getState(windowId);
    if (!st?.errorState) return false;
    if (st.errorState.fixed) return false;
    return Date.now() < st.errorState.keepUntil;
}

/**
 * 标记错误已被 Agent 修复
 */
function markFixed(windowId, fixedBy = 'agent') {
    const st = getState(windowId);
    if (st) {
        st.fixed = true;
        st.errorState = null;
        if (st.browser) {
            st.browser._errorState = null;
        }
        errorTracker.logInfo('BrowserDriver', `✅ 错误已修复 id=${windowId} by ${fixedBy}`);
    }
}

// ==================== 列出所有窗口状态 ====================

async function listAll() {
    const wins = await listWindows();
    const result = [];

    for (const w of wins) {
        const st = _browserStates.get(String(w.id));
        result.push({
            id: w.id,
            name: w.name,
            status: w.status === 1 ? 'running' : 'closed',
            proxy: w.host && w.port ? `${w.host}:${w.port}` : null,
            proxyType: w.proxyType,
            isAllowed: isAllowedWindow(w.name),
            mode: st?.mode || null,
            errorState: st?.errorState || null,
            isErrorKept: st ? isErrorKept(w.id) : false
        });
    }

    return result;
}

// ==================== 导出 ====================

module.exports = {
    // 打开浏览器
    open,
    openProgrammatic,
    openWhitelist,

    // 窗口管理
    close,
    reset: resetBrowser,
    refreshFingerprint,
    clearCache,

    // 错误保持
    markError,
    getErrorState,
    isErrorKept,
    markFixed,

    // 状态查询
    listAll,
    listWindows,
    getState,

    // 常量
    BROWSER_MODE,
    ERROR_KEEP_MS,
    DEFAULT_VIEWPORT,
    API_URL
};

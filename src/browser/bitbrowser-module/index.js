/**
 * BitBrowser Module - 指纹浏览器集成模块
 *
 * 核心功能:
 * - 程序化创建/打开/关闭 BitBrowser 窗口
 * - 代理注入（支持 http/socks5 格式）
 * - CDP over WebSocket 连接
 * - 错误保持机制：报错后保持窗口，Agent 可接入修复
 * - 错误分类和结构化日志
 */

const axios = require('axios');
const { chromium } = require('playwright');
const errorTracker = require('../../core/error-tracker');

const CONFIG = {
    apiUrl: process.env.BITBROWSER_API_URL || 'http://127.0.0.1:54345',
    provider: process.env.BROWSER_PROVIDER || 'bitbrowser',
    groupId: process.env.BITBROWSER_GROUP_ID || '',
    workerId: process.env.WORKER_ID || '',
    poolSize: parseInt(process.env.BITBROWSER_POOL_SIZE || '20', 10)
};

// 错误保持时间（毫秒）
const ERROR_KEEP_MS = parseInt(process.env.BROWSER_ERROR_KEEP_MS || '60000', 10);

const ALWAYS_FRESH_MODE = true;
let mutex = null;

// 窗口状态表：windowId -> { errorState, errorKeepUntil }
const _windowStates = new Map();

const WIN_PLATFORMS = ['Win32', 'Win32', 'Win32', 'Win64'];

async function acquireMutex(timeoutMs = 30000) {
    const start = Date.now();
    while (mutex) {
        if (Date.now() - start > timeoutMs) {
            throw new errorTracker.LoginError('获取窗口互斥锁超时', 'BB_MUTEX_TIMEOUT', 'browser');
        }
        await new Promise(r => setTimeout(r, 100));
    }
    mutex = true;
}

function releaseMutex() {
    mutex = null;
}

function isBitBrowserProvider() {
    return CONFIG.provider === 'bitbrowser';
}

function parseProxy(proxyUrl) {
    if (!proxyUrl) {
        return { proxyMethod: 2, proxyType: 'noproxy' };
    }
    
    const trimmed = String(proxyUrl).trim();
    
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d+$/.test(trimmed)) {
        const [host, port] = trimmed.split(':');
        return {
            proxyMethod: 2,
            proxyType: 'http',
            host: host,
            port: parseInt(port, 10),
            proxyUserName: '',
            proxyPassword: ''
        };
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
        errorTracker.logWarn('BitBrowser', `代理格式解析失败: ${trimmed}`);
        return { proxyMethod: 2, proxyType: 'noproxy' };
    }
}

async function apiPost(path, body = {}) {
    const url = `${CONFIG.apiUrl}${path}`;
    try {
        const response = await axios.post(url, body, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 90000,
            proxy: false
        });

        const data = response.data;
        if (data && data.success === false) {
            throw new errorTracker.BrowserError(`BitBrowser API [${path}]: ${data.msg || JSON.stringify(data)}`);
        }

        return data;
    } catch (error) {
        if (error.code === 'ECONNREFUSED') {
            throw new errorTracker.BrowserError('BitBrowser 连接被拒绝，请确保 BitBrowser 已启动');
        }
        if (error instanceof errorTracker.BrowserError) throw error;
        throw error;
    }
}

async function createAndOpenBitBrowserWindow(proxyFields = {}, options = {}) {
    const workerId = options.workerId || CONFIG.workerId || '';
    const windowName = `${workerId ? `${workerId}-` : ''}bb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const winPlatform = WIN_PLATFORMS[Math.floor(Math.random() * WIN_PLATFORMS.length)];
    
    const createBody = {
        name: windowName,
        platform: options.platform || 'https://chatgpt.com',
        platformIcon: options.platformIcon || 'chatgpt',
        url: options.startUrl || '',
        remark: options.remark || 'bitbrowser-module',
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
    
    if (CONFIG.groupId) {
        createBody.groupId = CONFIG.groupId;
    }
    
        errorTracker.logInfo('BitBrowser', `创建窗口: ${windowName}`);
    const createRes = await apiPost('/browser/update', createBody);
    const windowId = createRes?.data?.id;
    
    if (!windowId) {
        throw new Error(`BitBrowser 创建窗口失败: ${JSON.stringify(createRes)}`);
    }
        errorTracker.logInfo('BitBrowser', `窗口已创建 id=${windowId}`);
    
        errorTracker.logInfo('BitBrowser', `打开窗口 id=${windowId}`);
    const openRes = await apiPost('/browser/open', { id: windowId });
    const wsUrl = openRes?.data?.ws;
    
    if (!wsUrl) {
        await apiPost('/browser/delete/ids', { ids: [windowId] }).catch(() => {});
        throw new Error(`BitBrowser 打开窗口失败: ${JSON.stringify(openRes)}`);
    }
    
    return {
        id: windowId,
        ws: wsUrl,
        driver: openRes?.data?.driver || '',
        coreVersion: openRes?.data?.coreVersion || '',
        name: windowName
    };
}

async function closeAndDeleteWindow(windowId) {
    if (!windowId) return;
    
    try {
        await apiPost('/browser/close', { id: windowId });
        errorTracker.logInfo('BitBrowser', `窗口已关闭 id=${windowId}`);
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `关闭窗口失败 id=${windowId}: ${e.message}`);
    }
    
    await new Promise(r => setTimeout(r, 1000));
    
    try {
        await apiPost('/browser/delete/ids', { ids: [windowId] });
        errorTracker.logInfo('BitBrowser', `窗口已删除 id=${windowId}`);
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `删除窗口失败 id=${windowId}: ${e.message}`);
    }
}

async function closeWindow(windowId) {
    if (!windowId) return;
    
    try {
        await apiPost('/browser/close', { id: windowId });
        errorTracker.logInfo('BitBrowser', `窗口已关闭 id=${windowId}`);
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `关闭窗口失败 id=${windowId}: ${e.message}`);
    }
}

async function deleteWindow(windowId) {
    if (!windowId) return;
    
    try {
        await apiPost('/browser/delete/ids', { ids: [windowId] });
        errorTracker.logInfo('BitBrowser', `窗口已删除 id=${windowId}`);
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `删除窗口失败 id=${windowId}: ${e.message}`);
    }
}

async function listWindows() {
    try {
        const res = await apiPost('/browser/list', { page: 0, pageSize: 100 });
        return res?.data?.list || [];
    } catch (e) {
        return [];
    }
}

async function acquireWindow(proxyUrl = '', options = {}) {
    await acquireMutex();

    try {
        const proxyFields = parseProxy(proxyUrl);
        const needsProxy = Boolean(proxyFields.host);
        const workerId = options.workerId || CONFIG.workerId || '';
        const remark = options.remark || '';
        const groupId = options.groupId || CONFIG.groupId || '';

        const wins = await listWindows();

        if (ALWAYS_FRESH_MODE || needsProxy) {
            if (needsProxy) {
                errorTracker.logInfo('BitBrowser', `强制新建窗口（使用代理 ${proxyFields.host}:${proxyFields.port}）`);
            }

            const myRunning = wins.filter(w => {
                if (w.isDelete || Number(w.status) !== 1) return false;
                if (workerId && w.name && String(w.name).startsWith(`${workerId}-`)) return true;
                if (!workerId && remark && w.remark && String(w.remark).includes(remark)) return true;
                if (!workerId && !remark && w.name && String(w.name).startsWith('bb-')) return true;
                return false;
            });

            if (myRunning.length > 0) {
                errorTracker.logInfo('BitBrowser', `关闭 ${myRunning.length} 个运行中窗口...`);
                for (const w of myRunning) {
                    try { await apiPost('/browser/close', { id: w.id }); } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 2000));

                for (const w of myRunning) {
                    try { await apiPost('/browser/delete/ids', { ids: [w.id] }); } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 1000));
            }

            const myClosed = wins.filter(w => {
                if (w.isDelete || Number(w.status) !== 0) return false;
                if (workerId && w.name && String(w.name).startsWith(`${workerId}-`)) return true;
                if (!workerId && remark && w.remark && String(w.remark).includes(remark)) return true;
                if (!workerId && !remark && w.name && String(w.name).startsWith('bb-')) return true;
                return false;
            });

            if (myClosed.length > 0) {
                errorTracker.logInfo('BitBrowser', `清理 ${myClosed.length} 个已关闭旧窗口...`);
                for (const w of myClosed) {
                    try { await apiPost('/browser/delete/ids', { ids: [w.id] }); } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 1000));
            }

            const newWin = await createAndOpenBitBrowserWindow(proxyFields, options);
            errorTracker.logInfo('BitBrowser', `新建窗口 id=${newWin.id} proxy=${proxyFields.host || '无代理'}`);
            return newWin;
        }
        
        const closed = wins
            .filter(w => Number(w.status) === 0 && !w.isDelete)
            .sort(() => Math.random() - 0.5);

        if (closed.length > 0) {
            const win = closed[0];
            errorTracker.logInfo('BitBrowser', `复用已有窗口 id=${win.id} name=${win.name}`);

            try {
                await apiPost('/browser/fingerprint/random', { browserId: win.id });
                errorTracker.logInfo('BitBrowser', `已刷新指纹 id=${win.id}`);
            } catch (e) {
                errorTracker.logWarn('BitBrowser', `刷新指纹失败 id=${win.id}: ${e.message}`);
            }
            
            const openRes = await apiPost('/browser/open', { id: win.id });
            const wsUrl = openRes?.data?.ws;
            
            if (!wsUrl) {
                throw new Error(`BitBrowser 打开窗口失败: ${JSON.stringify(openRes)}`);
            }
            
            return {
                id: win.id,
                ws: wsUrl,
                driver: openRes?.data?.driver || '',
                coreVersion: openRes?.data?.coreVersion || '',
                name: win.name
            };
        }

        errorTracker.logInfo('BitBrowser', `无可用窗口，创建新窗口...`);
        return await createAndOpenBitBrowserWindow(proxyFields, options);
        
    } finally {
        releaseMutex();
    }
}

async function openBrowser(proxyUrl = '', options = {}) {
    const win = await acquireWindow(proxyUrl, options);

    errorTracker.logInfo('BitBrowser', `窗口已打开 id=${win.id} ws=${win.ws.slice(0, 50)}...`);

    const browser = await chromium.connectOverCDP(win.ws);
    browser.windowId = win.id;

    try {
        const ctx = await browser.contexts()[0];
        if (ctx) {
            for (const p of await ctx.pages()) await p.close().catch(() => {});
            await ctx.close().catch(() => {});
        }
    } catch (_) {}

    const rawClose = browser.close.bind(browser);
    const newCtx = await browser.newContext();
    const page = await newCtx.newPage();
    let closed = false;
    let errorOccurred = false;
    let keepOpenUntil = 0;

    // 错误保持状态
    let _errorState = null;

    /**
     * 标记错误，激活错误保持机制
     * 浏览器窗口将保持打开状态，允许 Agent 接入修复
     * @param {object} state - 错误状态 { severity, stepName, errorMessage, keepMs }
     */
    browser.markError = (state = {}) => {
        errorOccurred = true;
        keepOpenUntil = Date.now() + (state.keepMs || ERROR_KEEP_MS);
        _errorState = {
            keepUntil: keepOpenUntil,
            severity: state.severity || 'error',
            stepName: state.stepName || 'unknown',
            errorMessage: state.errorMessage || '',
            activatedAt: new Date().toISOString(),
            fixed: false
        };
        _windowStates.set(win.id, _errorState);
        errorTracker.logWarn('BitBrowser', `🔴 错误保持激活 id=${win.id}，窗口将保持 ${Math.round((state.keepMs || ERROR_KEEP_MS) / 1000)}s`, _errorState);
    };

    /**
     * 标记错误已被 Agent 修复，窗口可继续使用或正常关闭
     */
    browser.markFixed = (fixedBy = 'agent') => {
        if (_errorState) {
            _errorState.fixed = true;
            _errorState.fixedBy = fixedBy;
            _errorState.fixedAt = new Date().toISOString();
            errorTracker.logInfo('BitBrowser', `✅ 错误已修复 id=${win.id} by ${fixedBy}`);
        }
        errorOccurred = false;
    };

    /**
     * 检查窗口是否处于错误保持状态
     */
    browser.isErrorKept = () => {
        if (!_errorState || _errorState.fixed) return false;
        return Date.now() < _errorState.keepUntil;
    };

    /**
     * 获取错误状态
     */
    browser.getErrorState = () => _errorState;

    browser.close = async () => {
        if (closed) return;
        closed = true;

        // 错误保持：等待 Agent 修复或超时
        if (errorOccurred && keepOpenUntil > 0 && !(_errorState?.fixed)) {
            const waitTime = Math.max(0, keepOpenUntil - Date.now());
            if (waitTime > 0) {
                errorTracker.logInfo('BitBrowser', `错误保持中，等待 ${Math.ceil(waitTime / 1000)}s，Agent 可接入修复 id=${win.id}...`);
                await new Promise(r => setTimeout(r, waitTime));
            }
        }

        try {
            await rawClose();
        } catch (e) {
            errorTracker.logWarn('BitBrowser', `CDP 关闭失败: ${e.message}`);
        }

        try {
            await apiPost('/browser/close', { id: win.id });
            errorTracker.logInfo('BitBrowser', `窗口已关闭 id=${win.id}`);
        } catch (e) {
            errorTracker.logWarn('BitBrowser', `关闭窗口失败 id=${win.id}: ${e.message}`);
        }

        if (ALWAYS_FRESH_MODE || errorOccurred) {
            try {
                await apiPost('/browser/delete/ids', { ids: [win.id] });
                errorTracker.logInfo('BitBrowser', `窗口已删除 id=${win.id}`);
            } catch (e) {
                errorTracker.logWarn('BitBrowser', `删除窗口失败 id=${win.id}: ${e.message}`);
            }
        }

        _windowStates.delete(win.id);
    };

    return { browser, page, windowId: win.id };
}

async function refreshFingerprint(windowId) {
    if (!windowId) return false;
    try {
        await apiPost('/browser/fingerprint/random', { browserId: windowId });
        errorTracker.logInfo('BitBrowser', `指纹已刷新 id=${windowId}`);
        return true;
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `刷新指纹失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

async function clearCache(windowId) {
    if (!windowId) return false;
    try {
        await apiPost('/browser/cache/clear', { ids: [windowId] });
        errorTracker.logInfo('BitBrowser', `缓存已清理 id=${windowId}`);
        return true;
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `清理缓存失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

async function clearCookies(windowId, domain = null) {
    if (!windowId) return false;
    try {
        const body = { ids: [windowId] };
        if (domain) body.domain = domain;
        await apiPost('/browser/cookies/clear', body);
        errorTracker.logInfo('BitBrowser', `Cookies 已清理 id=${windowId}`);
        return true;
    } catch (e) {
        errorTracker.logWarn('BitBrowser', `清理 Cookies 失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

async function resetBrowser(browser, page, windowId) {
    errorTracker.logInfo('BitBrowser', '开始一站式重置...');
    
    let success = true;
    
    if (windowId) {
        const fpOk = await refreshFingerprint(windowId);
        if (!fpOk) success = false;
    }
    
    await new Promise(r => setTimeout(r, 500));
    await clearCookies(windowId);
    await clearCache(windowId);
    
    if (page) {
        try {
            const newPage = await page.context().newPage();
            await newPage.goto('about:blank', { timeout: 5000 }).catch(() => {});
            await page.close().catch(() => {});
            errorTracker.logInfo('BitBrowser', '页面已重置');
        } catch (e) {
            errorTracker.logWarn('BitBrowser', `重置页面失败: ${e.message}`);
            success = false;
        }
    }
    
    errorTracker.logInfo('BitBrowser', success ? '一站式重置完成' : '一站式重置部分失败');
    return success;
}

async function batchRefreshFingerprints(windowIds) {
    if (!Array.isArray(windowIds) || !windowIds.length) return false;
    
    let ok = 0;
    for (const wid of windowIds) {
        try {
            await apiPost('/browser/fingerprint/random', { browserId: wid });
            ok++;
        } catch (_) {}
    }
    
        errorTracker.logInfo('BitBrowser', `批量刷新指纹: ${ok}/${windowIds.length}`);
    return ok > 0;
}

function buildLocalLaunchOptions(launchOptions = {}) {
    const args = ['--incognito', '--disable-blink-features=AutomationControlled', '--no-sandbox'];
    
    if (process.env.IGNORE_CERT_ERRORS === '1') {
        args.push('--ignore-certificate-errors');
        args.push('--allow-insecure-localhost');
    }
    
    return {
        ...launchOptions,
        headless: process.env.HEADFUL !== '1',
        args
    };
}

module.exports = {
    CONFIG,
    ALWAYS_FRESH_MODE,
    isBitBrowserProvider,
    parseProxy,
    apiPost,
    acquireWindow,
    createAndOpenBitBrowserWindow,
    closeAndDeleteWindow,
    closeWindow,
    deleteWindow,
    listWindows,
    openBrowser,
    refreshFingerprint,
    clearCache,
    clearCookies,
    resetBrowser,
    batchRefreshFingerprints,
    buildLocalLaunchOptions
};

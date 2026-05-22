/**
 * BitBrowser Module - 指纹浏览器集成模块
 * 
 * 功能:
 * - 创建和管理 BitBrowser 浏览器窗口
 * - 代理配置解析
 * - 窗口池管理
 * - 指纹刷新和缓存清理
 * - 多浏览器提供商支持
 * 
 * @author Auto Generated
 * @version 1.0.0
 */

const axios = require('axios');
const { chromium } = require('playwright');

// ==================== 配置 ====================

const CONFIG = {
    apiUrl: process.env.BITBROWSER_API_URL || 'http://127.0.0.1:54345',
    provider: process.env.BROWSER_PROVIDER || 'bitbrowser',
    groupId: process.env.BITBROWSER_GROUP_ID || '',
    workerId: process.env.WORKER_ID || '',
    poolSize: parseInt(process.env.BITBROWSER_POOL_SIZE || '20', 10)
};

// 强制每次新建窗口模式（确保指纹纯净）
const ALWAYS_FRESH_MODE = true;

// 窗口池
const windowPool = new Map();
let mutex = null;

// Windows 平台随机化
const WIN_PLATFORMS = ['Win32', 'Win32', 'Win32', 'Win64'];

// ==================== 互斥锁 ====================

/**
 * 获取进程内互斥锁
 */
async function acquireMutex(timeoutMs = 30000) {
    const start = Date.now();
    while (mutex) {
        if (Date.now() - start > timeoutMs) {
            throw new Error('获取窗口互斥锁超时');
        }
        await new Promise(r => setTimeout(r, 100));
    }
    mutex = true;
}

function releaseMutex() {
    mutex = null;
}

// ==================== 工具函数 ====================

/**
 * 判断是否为 BitBrowser 提供商
 */
function isBitBrowserProvider() {
    return CONFIG.provider === 'bitbrowser';
}

/**
 * 判断是否为本地浏览器
 */
function isLocalProvider() {
    return CONFIG.provider === 'local';
}

/**
 * 判断是否为 Steel 浏览器
 */
function isSteelProvider() {
    return CONFIG.provider === 'steel';
}

/**
 * 解析代理 URL 为 BitBrowser 代理字段
 * 
 * @param {string} proxyUrl - 代理 URL，格式: 
 *   - http://user:pass@host:port
 *   - socks5://user:pass@host:port
 *   - ip:port (需要添加 socks5:// 前缀使用)
 * @returns {object} BitBrowser 代理配置
 */
function parseProxy(proxyUrl) {
    if (!proxyUrl) {
        return { proxyMethod: 2, proxyType: 'noproxy' };
    }
    
    const trimmed = String(proxyUrl).trim();
    
    // 处理 B2Proxy 返回的简单格式: ip:port
    // 需要添加 socks5:// 前缀才能正确解析
    if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}:\d+$/.test(trimmed)) {
        const [host, port] = trimmed.split(':');
        return {
            proxyMethod: 2,
            proxyType: 'socks5',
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
        console.warn(`[BitBrowser] 代理格式解析失败: ${trimmed}`);
        return { proxyMethod: 2, proxyType: 'noproxy' };
    }
}

// ==================== API 请求 ====================

/**
 * BitBrowser API 请求
 * 
 * @param {string} path - API 路径
 * @param {object} body - 请求体
 * @returns {Promise<object>} API 响应
 */
async function apiPost(path, body = {}) {
    const url = `${CONFIG.apiUrl}${path}`;
    try {
        const response = await axios.post(url, body, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 60000,
            proxy: false
        });
        
        const data = response.data;
        if (data && data.success === false) {
            throw new Error(`BitBrowser API 错误 [${path}]: ${data.msg || JSON.stringify(data)}`);
        }
        
        return data;
    } catch (error) {
        if (error.code === 'ECONNREFUSED') {
            throw new Error(`BitBrowser 连接被拒绝，请确保 BitBrowser 已启动`);
        }
        throw error;
    }
}

// ==================== 窗口管理 ====================

/**
 * 创建并打开 BitBrowser 窗口
 * 
 * @param {object} proxyFields - 代理配置（parseProxy 返回的字段）
 * @param {object} options - 扩展选项
 * @param {string} options.startUrl - 启动时打开的 URL
 * @param {string} options.platform - 平台标识
 * @param {string} options.platformIcon - 平台图标
 * @param {string} options.remark - 备注
 * @returns {Promise<object>} 窗口信息 { id, ws, driver, coreVersion, name }
 */
async function createAndOpenBitBrowserWindow(proxyFields = {}, options = {}) {
    const windowName = `${CONFIG.workerId ? `${CONFIG.workerId}-` : ''}bc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const winPlatform = WIN_PLATFORMS[Math.floor(Math.random() * WIN_PLATFORMS.length)];
    
    // 构建创建窗口请求体
    const createBody = {
        name: windowName,
        platform: options.platform || 'https://chatgpt.com',
        platformIcon: options.platformIcon || 'chatgpt',
        url: options.startUrl || '',
        remark: options.remark || 'browser-channel',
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
    
    // 1. 创建窗口
    console.log(`[BitBrowser] 创建窗口: ${windowName}`);
    const createRes = await apiPost('/browser/update', createBody);
    const windowId = createRes?.data?.id;
    
    if (!windowId) {
        throw new Error(`BitBrowser 创建窗口失败: ${JSON.stringify(createRes)}`);
    }
    console.log(`[BitBrowser] 窗口已创建 id=${windowId}`);
    
    // 2. 打开窗口
    console.log(`[BitBrowser] 打开窗口 id=${windowId}`);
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

/**
 * 关闭并删除窗口
 */
async function closeAndDeleteWindow(windowId) {
    if (!windowId) return;
    
    try {
        await apiPost('/browser/close', { id: windowId });
        console.log(`[BitBrowser] 窗口已关闭 id=${windowId}`);
    } catch (e) {
        console.warn(`[BitBrowser] 关闭窗口失败 id=${windowId}: ${e.message}`);
    }
    
    await new Promise(r => setTimeout(r, 1000));
    
    try {
        await apiPost('/browser/delete/ids', { ids: [windowId] });
        console.log(`[BitBrowser] 窗口已删除 id=${windowId}`);
    } catch (e) {
        console.warn(`[BitBrowser] 删除窗口失败 id=${windowId}: ${e.message}`);
    }
}

/**
 * 关闭浏览器（仅关闭窗口，不删除指纹配置）
 */
async function closeWindow(windowId) {
    if (!windowId) return;
    
    try {
        await apiPost('/browser/close', { id: windowId });
        console.log(`[BitBrowser] 窗口已关闭 id=${windowId}`);
    } catch (e) {
        console.warn(`[BitBrowser] 关闭窗口失败 id=${windowId}: ${e.message}`);
    }
}

/**
 * 删除窗口（包括指纹配置）
 */
async function deleteWindow(windowId) {
    if (!windowId) return;
    
    try {
        await apiPost('/browser/delete/ids', { ids: [windowId] });
        console.log(`[BitBrowser] 窗口已删除 id=${windowId}`);
    } catch (e) {
        console.warn(`[BitBrowser] 删除窗口失败 id=${windowId}: ${e.message}`);
    }
}

/**
 * 列表所有窗口
 */
async function listWindows() {
    try {
        const res = await apiPost('/browser/list', { page: 0, pageSize: 100 });
        return res?.data?.list || [];
    } catch (e) {
        return [];
    }
}

// ==================== 浏览器获取 ====================

/**
 * 获取浏览器窗口（强制新建模式）
 * 
 * @param {string} proxyUrl - 代理 URL
 * @param {object} options - 扩展选项
 * @returns {Promise<object>} 窗口信息
 */
async function acquireWindow(proxyUrl = '', options = {}) {
    await acquireMutex();
    
    try {
        const proxyFields = parseProxy(proxyUrl);
        const needsProxy = Boolean(proxyFields.host);
        
        console.log(`[BitBrowser] acquireWindow 开始: proxyUrl=${proxyUrl || '无'}, needsProxy=${needsProxy}, ALWAYS_FRESH_MODE=${ALWAYS_FRESH_MODE}`);
        
        // 获取窗口列表
        const wins = await listWindows();
        console.log(`[BitBrowser] 当前窗口数: ${wins.length}`);
        
        // 强制每次新建窗口模式
        if (ALWAYS_FRESH_MODE || needsProxy) {
            if (needsProxy) {
                console.log(`[BitBrowser] 强制新建窗口（使用代理 ${proxyFields.host}:${proxyFields.port}）`);
            }
            
            // 1. 关闭当前 worker 的所有运行中窗口
            const myRunning = wins.filter(w => 
                !w.isDelete && 
                Number(w.status) === 1 && 
                (!CONFIG.workerId || (w.name && String(w.name).startsWith(`${CONFIG.workerId}-`)))
            );
            
            console.log(`[BitBrowser] 找到 ${myRunning.length} 个运行中的窗口需要关闭`);
            
            if (myRunning.length > 0) {
                for (const w of myRunning) {
                    console.log(`[BitBrowser]   关闭: id=${w.id}, name=${w.name}, status=${w.status}`);
                }
                console.log(`[BitBrowser] 关闭 ${myRunning.length} 个运行中窗口...`);
                for (const w of myRunning) {
                    try {
                        await apiPost('/browser/close', { id: w.id });
                    } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 2000));
                
                for (const w of myRunning) {
                    try {
                        await apiPost('/browser/delete/ids', { ids: [w.id] });
                    } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 1000));
            }
            
            // 2. 删除当前 worker 的已关闭窗口
            const myClosed = wins.filter(w => 
                Number(w.status) === 0 && 
                !w.isDelete && 
                (!CONFIG.workerId || (w.name && String(w.name).startsWith(`${CONFIG.workerId}-`)))
            );
            
            console.log(`[BitBrowser] 找到 ${myClosed.length} 个已关闭的窗口需要清理`);
            
            if (myClosed.length > 0) {
                for (const w of myClosed) {
                    console.log(`[BitBrowser]   清理: id=${w.id}, name=${w.name}, status=${w.status}`);
                }
                console.log(`[BitBrowser] 清理 ${myClosed.length} 个已关闭旧窗口...`);
                for (const w of myClosed) {
                    try {
                        await apiPost('/browser/delete/ids', { ids: [w.id] });
                    } catch (_) {}
                }
                await new Promise(r => setTimeout(r, 1000));
            }
            
            // 3. 创建全新窗口
            console.log(`[BitBrowser] 准备创建新窗口...`);
            const newWin = await createAndOpenBitBrowserWindow(proxyFields, options);
            console.log(`[BitBrowser] 新建窗口成功: id=${newWin.id}, name=${newWin.name}`);
            return newWin;
        }
        
        // 复用已有窗口
        const closed = wins
            .filter(w => Number(w.status) === 0 && !w.isDelete)
            .sort(() => Math.random() - 0.5);

        if (closed.length > 0) {
            const win = closed[0];
            console.log(`[BitBrowser] 复用已有窗口 id=${win.id} name=${win.name}`);

            try {
                await apiPost('/browser/fingerprint/random', { browserId: win.id });
                console.log(`[BitBrowser] 已刷新指纹 id=${win.id}`);
            } catch (e) {
                console.warn(`[BitBrowser] 刷新指纹失败 id=${win.id}: ${e.message}`);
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

        console.log(`[BitBrowser] 无可用窗口，创建新窗口...`);
        return await createAndOpenBitBrowserWindow(proxyFields, options);
        
    } finally {
        releaseMutex();
    }
}

/**
 * 打开浏览器并返回 browser 对象
 * 
 * @param {string} proxyUrl - 代理 URL
 * @param {object} options - 扩展选项
 * @returns {Promise<object>} { browser, windowId }
 */
async function openBrowser(proxyUrl = '', options = {}) {
    const win = await acquireWindow(proxyUrl, options);
    
    console.log(`[BitBrowser] 窗口已打开 id=${win.id} ws=${win.ws.slice(0, 50)}...`);
    
    const browser = await chromium.connectOverCDP(win.ws);
    browser.windowId = win.id;
    
    // 关闭多余标签页
    try {
        const ctx = browser.contexts()[0];
        if (ctx) {
            const pages = ctx.pages();
            if (pages.length > 1) {
                for (let i = 1; i < pages.length; i++) {
                    await pages[i].close().catch(() => {});
                }
            }
            const firstPage = pages[0];
            if (firstPage) {
                const url = firstPage.url();
                if (url && url !== 'about:blank') {
                    await firstPage.goto('about:blank', { waitUntil: 'commit' }).catch(() => {});
                }
            }
        }
    } catch (e) {
        console.warn(`[BitBrowser] 关闭多余标签页失败: ${e.message}`);
    }
    
    // 包装关闭函数
    const rawClose = browser.close.bind(browser);
    let closed = false;
    let errorOccurred = false;
    let keepOpenUntil = 0;
    
    browser.markError = () => {
        errorOccurred = true;
        keepOpenUntil = Date.now() + 15000;
        console.log(`[BitBrowser] 标记错误，窗口 ${win.id} 将保持 15 秒后关闭`);
    };
    
    browser.close = async () => {
        if (closed) return;
        closed = true;

        if (errorOccurred && keepOpenUntil > 0) {
            const waitTime = Math.max(0, keepOpenUntil - Date.now());
            if (waitTime > 0) {
                console.log(`[BitBrowser] 错误保留 ${Math.ceil(waitTime / 1000)}s 后关闭窗口 ${win.id}...`);
                await new Promise(r => setTimeout(r, waitTime));
            }
        }

        try {
            await rawClose();
        } catch (e) {
            console.warn(`[BitBrowser] CDP 关闭失败: ${e.message}`);
        }

        try {
            await apiPost('/browser/close', { id: win.id });
            console.log(`[BitBrowser] 窗口已关闭 id=${win.id}`);
        } catch (e) {
            console.warn(`[BitBrowser] 关闭窗口失败 id=${win.id}: ${e.message}`);
        }

        if (ALWAYS_FRESH_MODE || errorOccurred) {
            try {
                await apiPost('/browser/delete/ids', { ids: [win.id] });
                console.log(`[BitBrowser] 窗口已删除 id=${win.id}`);
            } catch (e) {
                console.warn(`[BitBrowser] 删除窗口失败 id=${win.id}: ${e.message}`);
            }
        }
    };
    
    return { browser, windowId: win.id };
}

// ==================== 指纹和缓存操作 ====================

/**
 * 刷新浏览器指纹
 */
async function refreshFingerprint(windowId) {
    if (!windowId) return false;
    try {
        await apiPost('/browser/fingerprint/random', { browserId: windowId });
        console.log(`[BitBrowser] 指纹已刷新 id=${windowId}`);
        return true;
    } catch (e) {
        console.warn(`[BitBrowser] 刷新指纹失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

/**
 * 清理浏览器缓存
 */
async function clearCache(windowId) {
    if (!windowId) return false;
    try {
        await apiPost('/browser/cache/clear', { ids: [windowId] });
        console.log(`[BitBrowser] 缓存已清理 id=${windowId}`);
        return true;
    } catch (e) {
        console.warn(`[BitBrowser] 清理缓存失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

/**
 * 清理浏览器 Cookies
 */
async function clearCookies(windowId, domain = null) {
    if (!windowId) return false;
    try {
        const body = { ids: [windowId] };
        if (domain) body.domain = domain;
        await apiPost('/browser/cookies/clear', body);
        console.log(`[BitBrowser] Cookies 已清理 id=${windowId}`);
        return true;
    } catch (e) {
        console.warn(`[BitBrowser] 清理 Cookies 失败 id=${windowId}: ${e.message}`);
        return false;
    }
}

/**
 * 一站式重置浏览器
 */
async function resetBrowser(browser, page, windowId) {
    console.log('[BitBrowser] 开始一站式重置...');
    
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
            console.log('[BitBrowser] 页面已重置');
        } catch (e) {
            console.warn(`[BitBrowser] 重置页面失败: ${e.message}`);
            success = false;
        }
    }
    
    console.log(success ? '[BitBrowser] 一站式重置完成' : '[BitBrowser] 一站式重置部分失败');
    return success;
}

/**
 * 批量刷新指纹
 */
async function batchRefreshFingerprints(windowIds) {
    if (!Array.isArray(windowIds) || !windowIds.length) return false;
    
    let ok = 0;
    for (const wid of windowIds) {
        try {
            await apiPost('/browser/fingerprint/random', { browserId: wid });
            ok++;
        } catch (_) {}
    }
    
    console.log(`[BitBrowser] 批量刷新指纹: ${ok}/${windowIds.length}`);
    return ok > 0;
}

/**
 * 批量清理缓存
 */
async function batchClearCache(windowIds) {
    if (!Array.isArray(windowIds) || !windowIds.length) return false;
    
    let ok = 0;
    for (const wid of windowIds) {
        try {
            await apiPost('/browser/cache/clear', { ids: [wid] });
            ok++;
        } catch (_) {}
    }
    
    console.log(`[BitBrowser] 批量清理缓存: ${ok}/${windowIds.length}`);
    return ok > 0;
}

// ==================== 本地浏览器 ====================

/**
 * 本地浏览器启动选项
 */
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

/**
 * 打开本地浏览器
 */
async function openLocalBrowser(proxyUrl = '', options = {}) {
    const launchOptions = buildLocalLaunchOptions({
        proxy: proxyUrl ? {
            server: proxyUrl
        } : undefined
    });
    
    console.log(`[LocalBrowser] 启动本地浏览器`);
    const browser = await chromium.launch(launchOptions);
    
    return { browser, windowId: null };
}

// ==================== 导出 ====================

module.exports = {
    // 配置
    CONFIG,
    ALWAYS_FRESH_MODE,
    
    // 提供商判断
    isBitBrowserProvider,
    isLocalProvider,
    isSteelProvider,
    
    // 工具函数
    parseProxy,
    apiPost,
    
    // 窗口管理
    acquireWindow,
    createAndOpenBitBrowserWindow,
    closeAndDeleteWindow,
    closeWindow,
    deleteWindow,
    listWindows,
    
    // 浏览器操作
    openBrowser,
    refreshFingerprint,
    clearCache,
    clearCookies,
    resetBrowser,
    
    // 批量操作
    batchRefreshFingerprints,
    batchClearCache,
    
    // 本地浏览器
    openLocalBrowser,
    buildLocalLaunchOptions
};

/**
 * 统一路径管理模块
 * 所有输出目录、快照路径、日志路径统一在此定义
 *
 * 目录结构:
 *   data/           - 数据库文件
 *   exports/        - 协议导出文件 (sub2api/CPA)
 *   snapshots/      - 错误快照 (HTML + PNG)
 *     snapshots/error/   - 错误截图
 *     snapshots/html/    - HTML 快照
 *   logs/           - 运行日志
 *     logs/run/          - 运行时日志
 *     logs/error/       - 错误日志
 *     logs/cdp/         - CDP 调试日志
 *   product_files/  - OAuth 产品文件 (sub2api/CPA)
 */

const path = require('path');
const fs = require('fs');

// 项目根目录（向上回退两层：src/core/ → src/ → 项目根）
const ROOT_DIR = path.join(__dirname, '..', '..');

// 顶层数据目录
const DATA_DIR = path.join(ROOT_DIR, 'data');
const EXPORTS_DIR = path.join(ROOT_DIR, 'exports');
const SNAPSHOTS_DIR = path.join(ROOT_DIR, 'snapshots');
const LOGS_DIR = path.join(ROOT_DIR, 'logs');
const PRODUCT_FILES_DIR = path.join(ROOT_DIR, 'product_files');

// 子目录（按功能划分）
const PRODUCT_FILES_SUB2API_DIR = path.join(PRODUCT_FILES_DIR, 'sub2api');
const PRODUCT_FILES_CPA_DIR = path.join(PRODUCT_FILES_DIR, 'cpa');

// snapshots 子目录
const SNAPSHOTS_ERROR_DIR = path.join(SNAPSHOTS_DIR, 'error');
const SNAPSHOTS_HTML_DIR = path.join(SNAPSHOTS_DIR, 'html');

// logs 子目录
const LOGS_RUN_DIR = path.join(LOGS_DIR, 'run');
const LOGS_ERROR_DIR = path.join(LOGS_DIR, 'error');
const LOGS_CDP_DIR = path.join(LOGS_DIR, 'cdp');

/**
 * 初始化所有输出目录
 */
function initOutputDirs() {
    const dirs = [
        DATA_DIR,
        EXPORTS_DIR,
        SNAPSHOTS_DIR,
        LOGS_DIR,
        PRODUCT_FILES_DIR,
        PRODUCT_FILES_SUB2API_DIR,
        PRODUCT_FILES_CPA_DIR,
        SNAPSHOTS_ERROR_DIR,
        SNAPSHOTS_HTML_DIR,
        LOGS_RUN_DIR,
        LOGS_ERROR_DIR,
        LOGS_CDP_DIR
    ];
    for (const dir of dirs) {
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
    }
}

// 初始化目录
initOutputDirs();

/**
 * 生成统一时间戳字符串
 */
function makeTimestamp(date = new Date()) {
    return date.toISOString().replace(/[:.]/g, '-');
}

/**
 * 获取快照文件路径（HTML 或 PNG）
 * @param {string} sessionId - 会话ID
 * @param {string} stepName - 步骤名
 * @param {'html'|'png'} type - 文件类型
 * @param {number|string|Date} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getSnapshotPath(sessionId, stepName, type = 'png', timestamp = Date.now()) {
    const ts = makeTimestamp(timestamp instanceof Date ? timestamp : new Date(timestamp));
    const safeSession = String(sessionId).replace(/[^a-zA-Z0-9_\-]/g, '_');
    const safeStep = String(stepName).replace(/[^a-zA-Z0-9_\-]/g, '_');
    const filename = `${safeSession}_${safeStep}_${ts}.${type}`;
    const dir = type === 'html' ? SNAPSHOTS_HTML_DIR : SNAPSHOTS_ERROR_DIR;
    return path.join(dir, filename);
}

/**
 * 获取错误截图路径（便捷别名，保持向后兼容）
 * @param {string} sessionId - 会话ID
 * @param {number|string} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getErrorScreenshotPath(sessionId, timestamp = Date.now()) {
    return getSnapshotPath(sessionId, 'error', 'png', timestamp);
}

/**
 * 获取错误 HTML 快照路径
 * @param {string} sessionId - 会话ID
 * @param {string} stepName - 步骤名
 * @param {number|string} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getErrorHtmlPath(sessionId, stepName, timestamp = Date.now()) {
    return getSnapshotPath(sessionId, stepName, 'html', timestamp);
}

/**
 * 获取运行时日志文件路径
 * @param {string} prefix - 日志前缀，如 'flow1', 'oauth', 'driver'
 * @param {number|string} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getRunLogPath(prefix = 'run', timestamp = Date.now()) {
    const ts = makeTimestamp(new Date(timestamp));
    return path.join(LOGS_RUN_DIR, `${prefix}_${ts}.log`);
}

/**
 * 获取错误日志文件路径
 * @param {string} prefix - 日志前缀
 * @param {number|string} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getErrorLogPath(prefix = 'error', timestamp = Date.now()) {
    const ts = makeTimestamp(new Date(timestamp));
    return path.join(LOGS_ERROR_DIR, `${prefix}_${ts}.json`);
}

/**
 * 获取 CDP 调试日志路径
 * @param {string} prefix - 日志前缀
 * @param {number|string} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getCdpLogPath(prefix = 'cdp', timestamp = Date.now()) {
    const ts = makeTimestamp(new Date(timestamp));
    return path.join(LOGS_CDP_DIR, `${prefix}_${ts}.log`);
}

/**
 * 获取导出文件路径（JSON）
 * @param {string} email - 邮箱地址（@和.会被替换）
 * @param {string} suffix - 文件后缀，如 '_complete'、'_paypal'
 * @param {'json'|'txt'} type - 文件类型
 * @returns {string} 完整文件路径
 */
function getExportPath(email, suffix = '', type = 'json') {
    const safeName = String(email).replace(/[@.]/g, '_');
    return path.join(EXPORTS_DIR, `${safeName}${suffix}.${type}`);
}

/**
 * 获取 OAuth 产品文件路径
 * @param {string} email - 邮箱地址
 * @param {'sub2api'|'cpa'} format - 协议格式
 * @returns {string} 完整文件路径
 */
function getProductFilePath(email, format = 'sub2api') {
    const safeName = String(email).replace(/[@.]/g, '_');
    const targetDir = format === 'cpa' ? PRODUCT_FILES_CPA_DIR : PRODUCT_FILES_SUB2API_DIR;
    return path.join(targetDir, `${safeName}.json`);
}

/**
 * 获取日志文件路径（通用，保持向后兼容）
 * @param {string} prefix - 日志前缀
 * @param {'log'|'png'} type - 文件类型
 * @param {number|string} timestamp - 时间戳
 * @returns {string} 完整文件路径
 */
function getLogPath(prefix, type = 'log', timestamp = Date.now()) {
    const ts = makeTimestamp(new Date(timestamp));
    return path.join(LOGS_DIR, `${prefix}_${ts}.${type}`);
}

module.exports = {
    // 常量目录
    ROOT_DIR,
    DATA_DIR,
    EXPORTS_DIR,
    SNAPSHOTS_DIR,
    LOGS_DIR,
    PRODUCT_FILES_DIR,
    PRODUCT_FILES_SUB2API_DIR,
    PRODUCT_FILES_CPA_DIR,

    // 子目录
    SNAPSHOTS_ERROR_DIR,
    SNAPSHOTS_HTML_DIR,
    LOGS_RUN_DIR,
    LOGS_ERROR_DIR,
    LOGS_CDP_DIR,

    // 初始化
    initOutputDirs,

    // 路径生成函数
    getSnapshotPath,
    getErrorScreenshotPath,
    getErrorHtmlPath,
    getRunLogPath,
    getErrorLogPath,
    getCdpLogPath,
    getExportPath,
    getProductFilePath,
    getLogPath,

    // 工具
    makeTimestamp
};

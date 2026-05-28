/**
 * 配置文件
 * 所有配置项都在这里集中管理
 */

const path = require('path');
const paths = require('./paths');

// 数据库配置
const DB_CONFIG = {
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'plus_papay',
    connectionLimit: 10
};

// BitBrowser 配置
const BITBROWSER_CONFIG = {
    apiUrl: process.env.BITBROWSER_API_URL || 'http://127.0.0.1:54345',
    groupId: process.env.BITBROWSER_GROUP_ID || '',
    workerId: process.env.WORKER_ID || '',
    poolSize: parseInt(process.env.BITBROWSER_POOL_SIZE || '20', 10)
};

// 浏览器配置
const BROWSER_CONFIG = {
    provider: process.env.BROWSER_PROVIDER || 'bitbrowser',
    headful: process.env.HEADFUL === '1',
    viewport: {
        width: parseInt(process.env.BROWSER_WIDTH || '1280', 10),
        height: parseInt(process.env.BROWSER_HEIGHT || '720', 10)
    }
};

// wremail API 配置
const WREMAIL_CONFIG = {
    apiBase: 'http://wremail.cc',
    getEmailsPath: '/api/GetLastEmails',
    defaultClientId: '9e5f94bc-e8a4-4e73-b8be-63364c29d753'
};

// 登录配置
const LOGIN_CONFIG = {
    // OTP 配置
    otp: {
        maxRetries: 5,
        pollInterval: 5000,
        inputTimeout: 45000,
        resendAfterSeconds: 30
    },
    // 回调服务器
    callback: {
        port: 1455,
        timeout: 60000
    },
    // 浏览器重试
    browser: {
        maxRetries: 3,
        retryDelay: 3000
    }
};

// 代理配置
const PROXY_CONFIG = {
    enabled: process.env.PROXY_ENABLED === 'true',
    provider: process.env.PROXY_PROVIDER || '',
    // OpenAI 代理
    openai: {
        pool: (process.env.OPENAI_PROXY_POOL || '').split(/[\n,;]+/).filter(Boolean),
        single: process.env.OPENAI_PROXY || ''
    },
    // PayPal 代理
    paypal: {
        pool: (process.env.PAYPAL_PROXY_POOL || '').split(/[\n,;]+/).filter(Boolean),
        single: process.env.PAYPAL_PROXY || ''
    }
};

// 错误追踪配置
const ERROR_TRACKING_CONFIG = {
    saveSnapshot: process.env.SAVE_SNAPSHOT !== 'false',
    saveScreenshot: process.env.SAVE_SCREENSHOT !== 'false',
    snapshotDir: process.env.SNAPSHOT_DIR || paths.SNAPSHOTS_DIR
};

// 统一路径导出（方便各模块引用）
const PATHS = {
    ROOT_DIR: paths.ROOT_DIR,
    DATA_DIR: paths.DATA_DIR,
    EXPORTS_DIR: paths.EXPORTS_DIR,
    SNAPSHOTS_DIR: paths.SNAPSHOTS_DIR,
    LOGS_DIR: paths.LOGS_DIR,
    PRODUCT_FILES_DIR: paths.PRODUCT_FILES_DIR,
    PRODUCT_FILES_SUB2API_DIR: paths.PRODUCT_FILES_SUB2API_DIR,
    PRODUCT_FILES_CPA_DIR: paths.PRODUCT_FILES_CPA_DIR,

    // 子目录
    SNAPSHOTS_ERROR_DIR: paths.SNAPSHOTS_ERROR_DIR,
    SNAPSHOTS_HTML_DIR: paths.SNAPSHOTS_HTML_DIR,
    LOGS_RUN_DIR: paths.LOGS_RUN_DIR,
    LOGS_ERROR_DIR: paths.LOGS_ERROR_DIR,
    LOGS_CDP_DIR: paths.LOGS_CDP_DIR,

    getSnapshotPath: paths.getSnapshotPath,
    getErrorScreenshotPath: paths.getErrorScreenshotPath,
    getErrorHtmlPath: paths.getErrorHtmlPath,
    getRunLogPath: paths.getRunLogPath,
    getErrorLogPath: paths.getErrorLogPath,
    getCdpLogPath: paths.getCdpLogPath,
    getExportPath: paths.getExportPath,
    getProductFilePath: paths.getProductFilePath,
    getLogPath: paths.getLogPath
};

// OAuth 配置
const OAUTH_CONFIG = {
    clientId: 'app_EMoamEEZ73f0CkXaXp7hrann',
    redirectUri: 'http://localhost:1455/auth/callback',
    authUrl: 'https://auth.openai.com/oauth/authorize',
    tokenUrl: 'https://auth.openai.com/oauth/token',
    scope: 'openid profile email offline_access'
};

// 日志配置
const LOG_CONFIG = {
    level: process.env.LOG_LEVEL || 'info',
    // debug: 0, info: 1, warn: 2, error: 3
    levels: {
        debug: 0,
        info: 1,
        warn: 2,
        error: 3
    }
};

// 辅助函数

/**
 * 获取配置项
 */
function getConfig(key) {
    const parts = key.split('.');
    let value = null;
    
    switch (parts[0]) {
        case 'db':
            value = DB_CONFIG;
            break;
        case 'bitbrowser':
            value = BITBROWSER_CONFIG;
            break;
        case 'browser':
            value = BROWSER_CONFIG;
            break;
        case 'wremail':
            value = WREMAIL_CONFIG;
            break;
        case 'login':
            value = LOGIN_CONFIG;
            break;
        case 'proxy':
            value = PROXY_CONFIG;
            break;
        case 'oauth':
            value = OAUTH_CONFIG;
            break;
        case 'error':
            value = ERROR_TRACKING_CONFIG;
            break;
        case 'log':
            value = LOG_CONFIG;
            break;
        default:
            return null;
    }
    
    // 支持点号访问深层属性
    for (let i = 1; i < parts.length; i++) {
        if (value && typeof value === 'object') {
            value = value[parts[i]];
        } else {
            return undefined;
        }
    }
    
    return value;
}

/**
 * 获取环境变量配置
 */
function getEnv(key, defaultValue = null) {
    return process.env[key] || defaultValue;
}

/**
 * 检查是否为生产环境
 */
function isProduction() {
    return process.env.NODE_ENV === 'production';
}

/**
 * 检查是否为调试模式
 */
function isDebug() {
    return process.env.DEBUG === 'true' || LOG_CONFIG.level === 'debug';
}

module.exports = {
    // 配置对象
    DB_CONFIG,
    BITBROWSER_CONFIG,
    BROWSER_CONFIG,
    WREMAIL_CONFIG,
    LOGIN_CONFIG,
    PROXY_CONFIG,
    OAUTH_CONFIG,
    ERROR_TRACKING_CONFIG,
    LOG_CONFIG,

    // 统一路径（所有模块统一使用这些路径常量）
    PATHS,

    // 辅助函数
    getConfig,
    getEnv,
    isProduction,
    isDebug
};

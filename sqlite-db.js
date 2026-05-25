/**
 * SQLite 数据库模块
 * 替代 MySQL，本地存储所有数据
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

// 数据库文件路径
const DB_PATH = path.join(__dirname, 'data', 'plus_paypal.db');

// 确保 data 目录存在
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
}

// 创建数据库连接
let db = null;

function getDb() {
    if (!db) {
        db = new Database(DB_PATH);
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
        console.log(`[SQLite] 数据库连接: ${DB_PATH}`);
    }
    return db;
}

// 初始化表结构
function initTables() {
    const database = getDb();
    
    // checkout_sessions 表
    database.exec(`
        CREATE TABLE IF NOT EXISTS checkout_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email VARCHAR(255) NOT NULL,
            paypal_url TEXT,
            status VARCHAR(32) DEFAULT 'pending',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    // pool_emails 表 (邮箱资产表)
    database.exec(`
        CREATE TABLE IF NOT EXISTS pool_emails (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email VARCHAR(255) NOT NULL,
            password VARCHAR(512) DEFAULT '',
            client_id VARCHAR(128) DEFAULT '',
            refresh_token TEXT,
            registered INTEGER DEFAULT 0,
            registered_at DATETIME,
            in_use INTEGER DEFAULT 0,
            locked_at DATETIME,
            locked_by VARCHAR(64),
            sort_order INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(email)
        )
    `);
    
    // access_tokens 表
    database.exec(`
        CREATE TABLE IF NOT EXISTS access_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email VARCHAR(255) NOT NULL,
            access_token TEXT,
            refresh_token TEXT,
            id_token TEXT,
            token_type VARCHAR(32) DEFAULT 'Bearer',
            expires_in INTEGER,
            expires_at DATETIME,
            account_id VARCHAR(128),
            user_id VARCHAR(128),
            plan_type VARCHAR(32) DEFAULT 'plus',
            sub VARCHAR(128),
            user_data TEXT,
            session_id VARCHAR(64),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(email)
        )
    `);
    
    // paypal_phones 表
    database.exec(`
        CREATE TABLE IF NOT EXISTS paypal_phones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone VARCHAR(32) NOT NULL,
            phone_prefix VARCHAR(16) DEFAULT '',
            sms_api_key VARCHAR(255) DEFAULT '',
            api_url VARCHAR(512) DEFAULT '',
            country VARCHAR(8) DEFAULT 'us',
            usage_count INTEGER DEFAULT 0,
            max_usage INTEGER DEFAULT 5,
            sort_order INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1,
            status VARCHAR(32) DEFAULT '正常',
            in_use INTEGER DEFAULT 0,
            locked_at DATETIME,
            locked_by VARCHAR(64),
            fail_count INTEGER DEFAULT 0,
            last_used_at DATETIME,
            last_success_at DATETIME,
            success_count INTEGER DEFAULT 0,
            disabled_reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(phone)
        )
    `);
    
    // oauth_phones 表
    database.exec(`
        CREATE TABLE IF NOT EXISTS oauth_phones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone VARCHAR(32) NOT NULL,
            phone_prefix VARCHAR(16) DEFAULT '',
            sms_api_key VARCHAR(255) DEFAULT '',
            api_url VARCHAR(512) DEFAULT '',
            country VARCHAR(8) DEFAULT 'us',
            usage_count INTEGER DEFAULT 0,
            max_usage INTEGER DEFAULT 5,
            sort_order INTEGER DEFAULT 0,
            is_active INTEGER DEFAULT 1,
            status VARCHAR(32) DEFAULT '正常',
            in_use INTEGER DEFAULT 0,
            locked_at DATETIME,
            locked_by VARCHAR(64),
            fail_count INTEGER DEFAULT 0,
            last_used_at DATETIME,
            last_success_at DATETIME,
            success_count INTEGER DEFAULT 0,
            disabled_reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(phone)
        )
    `);
    
    // sms_verification_logs 表
    database.exec(`
        CREATE TABLE IF NOT EXISTS sms_verification_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone VARCHAR(32) NOT NULL,
            phone_type VARCHAR(32) DEFAULT 'paypal',
            session_id VARCHAR(64),
            request_id VARCHAR(128),
            code VARCHAR(16),
            code_expired_at DATETIME,
            status VARCHAR(32) DEFAULT 'pending',
            error_message TEXT,
            duration_ms INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    
    console.log('[SQLite] 表初始化完成');
}

// 异步包装层（兼容原有 async/await 写法）
async function asyncWrapper(fn) {
    return fn();
}

// ========== checkout_sessions 操作 ==========

/**
 * 保存 Checkout Session
 */
function saveCheckoutSession(email, checkoutData) {
    const database = getDb();
    const stmt = database.prepare(`
        INSERT OR REPLACE INTO checkout_sessions (email, paypal_url, status, updated_at)
        VALUES (?, ?, 'pending', CURRENT_TIMESTAMP)
    `);
    return stmt.run(email, checkoutData.url || '');
}

function saveCheckoutSessionAsync(email, checkoutData) {
    return saveCheckoutSession(email, checkoutData);
}

async function getPendingSessionAsync() {
    return getPendingSession();
}

async function updateSessionStatusAsync(id, status) {
    return updateSessionStatus(id, status);
}

async function insertSessionAsync(email, paypalUrl) {
    return insertSession(email, paypalUrl);
}

async function getAllSessionsAsync() {
    return getAllSessions();
}

function getPendingSession() {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM checkout_sessions WHERE status = \'pending\' ORDER BY RANDOM() LIMIT 1');
    return stmt.get();
}

function updateSessionStatus(id, status) {
    const database = getDb();
    const stmt = database.prepare('UPDATE checkout_sessions SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?');
    return stmt.run(status, id);
}

function insertSession(email, paypalUrl) {
    const database = getDb();
    const stmt = database.prepare("INSERT INTO checkout_sessions (email, paypal_url, status) VALUES (?, ?, 'pending')");
    return stmt.run(email, paypalUrl);
}

function getAllSessions() {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM checkout_sessions ORDER BY created_at DESC');
    return stmt.all();
}

// ========== paypal_phones 操作 ==========

function getAvailablePayPalPhone(country = null) {
    const database = getDb();
    let sql = 'SELECT * FROM paypal_phones WHERE in_use = 0 AND status = \'正常\'';
    if (country) {
        sql += ' AND country = ?';
    }
    sql += ' ORDER BY success_count DESC, id ASC LIMIT 1';
    const stmt = database.prepare(sql);
    return country ? stmt.get(country) : stmt.get();
}

function lockPayPalPhone(phone, lockedBy) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ? WHERE phone = ? AND in_use = 0');
    return stmt.run(lockedBy, phone);
}

function releasePayPalPhone(phone) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1 WHERE phone = ?');
    return stmt.run(phone);
}

function markPayPalPhoneSuccess(phone) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET success_count = success_count + 1, last_success_at = CURRENT_TIMESTAMP, in_use = 0, locked_at = NULL, locked_by = NULL WHERE phone = ?');
    return stmt.run(phone);
}

function markPayPalPhoneFailed(phone, reason) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET fail_count = fail_count + 1, disabled_reason = ? WHERE phone = ?');
    return stmt.run(reason, phone);
}

function getAllPayPalPhones() {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM paypal_phones ORDER BY id');
    return stmt.all();
}

function insertPayPalPhone(phone, apiUrl, country = 'us') {
    const database = getDb();
    const stmt = database.prepare('INSERT OR IGNORE INTO paypal_phones (phone, api_url, country) VALUES (?, ?, ?)');
    return stmt.run(phone, apiUrl, country);
}

// ========== access_tokens 操作 ==========

/**
 * 保存 AccessToken
 */
function saveAccessToken(email, tokenData, sessionId = null) {
    const database = getDb();
    const stmt = database.prepare(`
        INSERT OR REPLACE INTO access_tokens 
        (email, access_token, refresh_token, id_token, token_type, expires_in, expires_at, 
         account_id, user_id, plan_type, sub, user_data, session_id, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `);
    
    const expiresAt = tokenData.expires_in
        ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
        : null;
    
    return stmt.run(
        email,
        tokenData.access_token || null,
        tokenData.refresh_token || null,
        tokenData.id_token || null,
        tokenData.token_type || 'Bearer',
        tokenData.expires_in || null,
        expiresAt,
        tokenData.account_id || null,
        tokenData.user_id || null,
        tokenData.plan_type || 'plus',
        tokenData.sub || null,
        typeof tokenData.user_data === 'string' ? tokenData.user_data : JSON.stringify(tokenData.user_data || {}),
        sessionId
    );
}

async function saveAccessTokenAsync(email, tokenData, sessionId) {
    return saveAccessToken(email, tokenData, sessionId);
}

/**
 * 获取 AccessToken
 */
function getAccessToken(email) {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM access_tokens WHERE email = ? LIMIT 1');
    return stmt.get(email);
}

async function getAccessTokenAsync(email) {
    return getAccessToken(email);
}

// ========== pool_emails 操作 (邮箱资产表) ==========

/**
 * 获取可用的邮箱资产
 */
function getAvailableEmail() {
    const database = getDb();
    const stmt = database.prepare(`
        SELECT * FROM pool_emails 
        WHERE is_active = 1 AND in_use = 0 AND registered = 0
        ORDER BY sort_order ASC, id ASC
        LIMIT 1
    `);
    return stmt.get();
}

/**
 * 锁定邮箱
 */
function lockEmail(email, lockedBy) {
    const database = getDb();
    const stmt = database.prepare(`
        UPDATE pool_emails 
        SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ?
        WHERE email = ? AND in_use = 0
    `);
    return stmt.run(lockedBy, email);
}

/**
 * 解锁邮箱
 */
function unlockEmail(email) {
    const database = getDb();
    const stmt = database.prepare(`
        UPDATE pool_emails 
        SET in_use = 0, locked_at = NULL, locked_by = NULL
        WHERE email = ?
    `);
    return stmt.run(email);
}

/**
 * 标记邮箱已注册
 */
function markEmailRegistered(email) {
    const database = getDb();
    const stmt = database.prepare(`
        UPDATE pool_emails 
        SET registered = 1, registered_at = CURRENT_TIMESTAMP, in_use = 0, locked_at = NULL, locked_by = NULL
        WHERE email = ?
    `);
    return stmt.run(email);
}

/**
 * 获取所有可用邮箱
 */
function getAllAvailableEmails(limit = 100) {
    const database = getDb();
    const stmt = database.prepare(`
        SELECT * FROM pool_emails 
        WHERE is_active = 1 AND registered = 0
        ORDER BY id ASC
        LIMIT ?
    `);
    return stmt.all(limit);
}

/**
 * 获取邮箱统计信息
 */
function getEmailStats() {
    const database = getDb();
    const total = database.prepare('SELECT COUNT(*) as count FROM pool_emails').get();
    const available = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE is_active = 1 AND registered = 0 AND in_use = 0').get();
    const registered = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE registered = 1').get();
    const inUse = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE in_use = 1').get();
    return {
        total: total.count,
        available: available.count,
        registered: registered.count,
        inUse: inUse.count
    };
}

/**
 * 批量插入邮箱
 */
function insertEmailsBatch(emails) {
    const database = getDb();
    const stmt = database.prepare(`
        INSERT OR IGNORE INTO pool_emails (email, password, client_id, refresh_token, is_active, registered, in_use, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `);
    
    const insertMany = database.transaction((items) => {
        let count = 0;
        for (const email of items) {
            const result = stmt.run(
                email.email,
                email.password || '',
                email.client_id || '',
                email.refresh_token || '',
                email.is_active !== undefined ? email.is_active : 1,
                email.registered || 0,
                email.in_use || 0
            );
            if (result.changes > 0) count++;
        }
        return count;
    });
    
    return insertMany(emails);
}

// 异步版本
async function getAvailableEmailAsync() {
    return getAvailableEmail();
}

async function lockEmailAsync(email, lockedBy) {
    return lockEmail(email, lockedBy);
}

async function unlockEmailAsync(email) {
    return unlockEmail(email);
}

async function markEmailRegisteredAsync(email) {
    return markEmailRegistered(email);
}

async function getAllAvailableEmailsAsync(limit) {
    return getAllAvailableEmails(limit);
}

async function getEmailStatsAsync() {
    return getEmailStats();
}

async function insertEmailsBatchAsync(emails) {
    return insertEmailsBatch(emails);
}

// ========== oauth_phones 操作 ==========

function getAvailableOAuthPhone(country = null) {
    const database = getDb();
    let sql = 'SELECT * FROM oauth_phones WHERE in_use = 0 AND status = \'正常\'';
    if (country) {
        sql += ' AND country = ?';
    }
    sql += ' ORDER BY success_count DESC, id ASC LIMIT 1';
    const stmt = database.prepare(sql);
    return country ? stmt.get(country) : stmt.get();
}

function lockOAuthPhone(phone, lockedBy) {
    const database = getDb();
    const stmt = database.prepare('UPDATE oauth_phones SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ? WHERE phone = ? AND in_use = 0');
    return stmt.run(lockedBy, phone);
}

function releaseOAuthPhone(phone) {
    const database = getDb();
    const stmt = database.prepare('UPDATE oauth_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1 WHERE phone = ?');
    return stmt.run(phone);
}

function markOAuthPhoneSuccess(phone) {
    const database = getDb();
    const stmt = database.prepare('UPDATE oauth_phones SET success_count = success_count + 1, last_success_at = CURRENT_TIMESTAMP, in_use = 0, locked_at = NULL, locked_by = NULL WHERE phone = ?');
    return stmt.run(phone);
}

function markOAuthPhoneFailed(phone, reason) {
    const database = getDb();
    const stmt = database.prepare('UPDATE oauth_phones SET fail_count = fail_count + 1, disabled_reason = ? WHERE phone = ?');
    return stmt.run(reason, phone);
}

// 异步版本
async function getAvailableOAuthPhoneAsync(country = null) {
    return getAvailableOAuthPhone(country);
}

async function lockOAuthPhoneAsync(phone, lockedBy) {
    return lockOAuthPhone(phone, lockedBy);
}

async function releaseOAuthPhoneAsync(phone) {
    return releaseOAuthPhone(phone);
}

async function markOAuthPhoneSuccessAsync(phone) {
    return markOAuthPhoneSuccess(phone);
}

async function markOAuthPhoneFailedAsync(phone, reason) {
    return markOAuthPhoneFailed(phone, reason);
}

// ========== sms_verification_logs 操作 ==========

// 异步包装层
async function getAvailablePayPalPhoneAsync(country = null) {
    return getAvailablePayPalPhone(country);
}

async function lockPayPalPhoneAsync(phone, lockedBy) {
    return lockPayPalPhone(phone, lockedBy);
}

async function releasePayPalPhoneAsync(phone) {
    return releasePayPalPhone(phone);
}

async function markPayPalPhoneSuccessAsync(phone) {
    return markPayPalPhoneSuccess(phone);
}

async function markPayPalPhoneFailedAsync(phone, reason) {
    return markPayPalPhoneFailed(phone, reason);
}

async function getAllPayPalPhonesAsync() {
    return getAllPayPalPhones();
}

async function saveSmsVerificationAsync(data) {
    return saveSmsVerification(data);
}

async function updateSmsVerificationAsync(id, data) {
    return updateSmsVerification(id, data);
}

async function getLatestSmsVerificationAsync(phone) {
    return getLatestSmsVerification(phone);
}

function saveSmsVerification(data) {
    const database = getDb();
    const stmt = database.prepare(`
        INSERT INTO sms_verification_logs (phone, phone_type, session_id, status)
        VALUES (?, ?, ?, 'pending')
    `);
    const result = stmt.run(data.phone, data.phone_type || 'paypal', data.session_id);
    return result.lastInsertRowid;
}

function updateSmsVerification(id, data) {
    const database = getDb();
    const fields = [];
    const values = [];
    
    if (data.code !== undefined) {
        fields.push('code = ?');
        values.push(data.code);
    }
    if (data.status !== undefined) {
        fields.push('status = ?');
        values.push(data.status);
    }
    if (data.duration_ms !== undefined) {
        fields.push('duration_ms = ?');
        values.push(data.duration_ms);
    }
    if (data.error_message !== undefined) {
        fields.push('error_message = ?');
        values.push(data.error_message);
    }
    
    fields.push('updated_at = CURRENT_TIMESTAMP');
    values.push(id);
    
    const stmt = database.prepare(`UPDATE sms_verification_logs SET ${fields.join(', ')} WHERE id = ?`);
    return stmt.run(...values);
}

function getLatestSmsVerification(phone) {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM sms_verification_logs WHERE phone = ? ORDER BY created_at DESC LIMIT 1');
    return stmt.get(phone);
}

// ========== 导出数据到 JSON（用于迁移） ==========

function exportToJson() {
    const database = getDb();
    return {
        checkout_sessions: database.prepare('SELECT * FROM checkout_sessions').all(),
        paypal_phones: database.prepare('SELECT * FROM paypal_phones').all(),
        sms_verification_logs: database.prepare('SELECT * FROM sms_verification_logs').all()
    };
}

// ========== 从 JSON 导入数据 ==========

function importFromJson(data) {
    const database = getDb();
    
    // 导入 checkout_sessions
    if (data.checkout_sessions) {
        const insertSession = database.prepare(`
            INSERT OR REPLACE INTO checkout_sessions (id, email, paypal_url, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const row of data.checkout_sessions) {
            insertSession.run(row.id, row.email, row.paypal_url, row.status, row.created_at, row.updated_at);
        }
    }
    
    // 导入 paypal_phones
    if (data.paypal_phones) {
        const insertPhone = database.prepare(`
            INSERT OR REPLACE INTO paypal_phones 
            (id, phone, phone_prefix, sms_api_key, api_url, country, usage_count, max_usage, sort_order, is_active, status, in_use, locked_at, locked_by, fail_count, last_used_at, last_success_at, success_count, disabled_reason, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const row of data.paypal_phones) {
            insertPhone.run(
                row.id, row.phone, row.phone_prefix, row.sms_api_key, row.api_url, row.country,
                row.usage_count, row.max_usage, row.sort_order, row.is_active, row.status, row.in_use,
                row.locked_at, row.locked_by, row.fail_count, row.last_used_at, row.last_success_at,
                row.success_count, row.disabled_reason, row.created_at, row.updated_at
            );
        }
    }
    
    console.log('[SQLite] 数据导入完成');
}

// 关闭数据库
function close() {
    if (db) {
        db.close();
        db = null;
        console.log('[SQLite] 数据库已关闭');
    }
}

// 初始化
initTables();

module.exports = {
    getDb,
    initTables,
    close,
    exportToJson,
    importFromJson,
    // checkout_sessions
    getPendingSession,
    updateSessionStatus,
    insertSession,
    getAllSessions,
    getPendingSessionAsync,
    updateSessionStatusAsync,
    insertSessionAsync,
    getAllSessionsAsync,
    saveCheckoutSession,
    saveCheckoutSessionAsync,
    // access_tokens
    saveAccessToken,
    saveAccessTokenAsync,
    getAccessToken,
    getAccessTokenAsync,
    // pool_emails (邮箱资产表)
    getAvailableEmail,
    lockEmail,
    unlockEmail,
    markEmailRegistered,
    getAllAvailableEmails,
    getEmailStats,
    insertEmailsBatch,
    getAvailableEmailAsync,
    lockEmailAsync,
    unlockEmailAsync,
    markEmailRegisteredAsync,
    getAllAvailableEmailsAsync,
    getEmailStatsAsync,
    insertEmailsBatchAsync,
    // paypal_phones
    getAvailablePayPalPhone,
    lockPayPalPhone,
    releasePayPalPhone,
    markPayPalPhoneSuccess,
    markPayPalPhoneFailed,
    getAllPayPalPhones,
    insertPayPalPhone,
    getAvailablePayPalPhoneAsync,
    lockPayPalPhoneAsync,
    releasePayPalPhoneAsync,
    markPayPalPhoneSuccessAsync,
    markPayPalPhoneFailedAsync,
    getAllPayPalPhonesAsync,
    // oauth_phones
    getAvailableOAuthPhone,
    lockOAuthPhone,
    releaseOAuthPhone,
    markOAuthPhoneSuccess,
    markOAuthPhoneFailed,
    getAvailableOAuthPhoneAsync,
    lockOAuthPhoneAsync,
    releaseOAuthPhoneAsync,
    markOAuthPhoneSuccessAsync,
    markOAuthPhoneFailedAsync,
    // sms_verification_logs
    saveSmsVerification,
    updateSmsVerification,
    getLatestSmsVerification,
    saveSmsVerificationAsync,
    updateSmsVerificationAsync,
    getLatestSmsVerificationAsync
};

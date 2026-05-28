/**
 * 数据库连接模块
 * 使用 better-sqlite3 连接本地 SQLite 数据库
 */

const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const paths = require('./paths');

// 数据库文件路径
const DB_PATH = path.join(paths.DATA_DIR, 'plus_paypal.db');

// 确保 data 目录存在（paths.js 初始化时已创建，此处兼容）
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
        console.log(`[DB] SQLite 数据库连接: ${DB_PATH}`);
    }
    return db;
}

// ========== 表初始化 ==========

function initTables() {
    const database = getDb();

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

    // login_sessions 表（简单会话追踪）
    database.exec(`
        CREATE TABLE IF NOT EXISTS login_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email VARCHAR(255),
            session_id VARCHAR(64) NOT NULL UNIQUE,
            status VARCHAR(32) DEFAULT 'pending',
            started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            completed_at DATETIME,
            error_message TEXT,
            error_code VARCHAR(32),
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // flow1_sessions 表（统一流程表：邮箱注册 + token + checkout + PayPal链接）
    database.exec(`
        CREATE TABLE IF NOT EXISTS flow1_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id VARCHAR(64) NOT NULL UNIQUE,
            email VARCHAR(255) NOT NULL,
            status VARCHAR(32) DEFAULT 'pending',
            step VARCHAR(32) DEFAULT 'init',
            email_status VARCHAR(32) DEFAULT 'unregistered',

            -- 浏览器信息
            browser_provider VARCHAR(32) DEFAULT 'bitbrowser',
            window_id VARCHAR(64),
            ws_url TEXT,

            -- 代理信息
            proxy_url VARCHAR(512),
            proxy_region VARCHAR(8) DEFAULT 'US',
            proxy_ip VARCHAR(45),

            -- 登录凭证（用于重试）
            client_id VARCHAR(128),
            refresh_token TEXT,

            -- Session 数据
            access_token TEXT,
            refresh_token_response TEXT,
            id_token TEXT,
            session_token TEXT,
            expires_at DATETIME,
            expires_in INTEGER,
            user_data TEXT,

            -- 用户信息
            user_id VARCHAR(128),
            user_name VARCHAR(256),
            user_email VARCHAR(256),
            chatgpt_account_id VARCHAR(128),
            chatgpt_plan_type VARCHAR(32) DEFAULT 'plus',

            -- Checkout 数据
            checkout_session_id VARCHAR(64),
            checkout_url TEXT,
            checkout_ui_mode VARCHAR(32),
            checkout_processor VARCHAR(64),
            checkout_status VARCHAR(32) DEFAULT 'pending',
            checkout_expires_at DATETIME,
            paypal_long_url TEXT,

            -- 持久化数据
            cookies TEXT,
            local_storage TEXT,
            user_agent VARCHAR(512),
            viewport VARCHAR(32),

            -- 统计
            login_attempts INTEGER DEFAULT 0,
            otp_attempts INTEGER DEFAULT 0,
            duration_ms INTEGER DEFAULT 0,

            -- 错误记录
            last_error TEXT,
            error_count INTEGER DEFAULT 0,

            -- 时间戳
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            started_at DATETIME,
            completed_at DATETIME,

            -- 关联
            proxy_asset_id INTEGER,
            phone_asset_id INTEGER
        )
    `);

    // flow1_step_logs 表（流程步骤详细日志）
    database.exec(`
        CREATE TABLE IF NOT EXISTS flow1_step_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id VARCHAR(64),
            step_name VARCHAR(64),
            step_order INTEGER DEFAULT 0,
            status VARCHAR(32) DEFAULT 'pending',
            message TEXT,
            details TEXT,
            duration_ms INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (session_id) REFERENCES flow1_sessions(session_id)
        )
    `);

    // sms_verification_logs 表
    database.exec(`
        CREATE TABLE IF NOT EXISTS sms_verification_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone VARCHAR(32),
            phone_type VARCHAR(32) DEFAULT 'paypal',
            session_id VARCHAR(64),
            code VARCHAR(16),
            status VARCHAR(32) DEFAULT 'pending',
            duration_ms INTEGER,
            error_message TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // paypal_phones 表（PayPal手机号资产）
    database.exec(`
        CREATE TABLE IF NOT EXISTS paypal_phones (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            phone VARCHAR(32) NOT NULL UNIQUE,
            country VARCHAR(8) DEFAULT 'US',
            status VARCHAR(32) DEFAULT '正常',
            in_use INTEGER DEFAULT 0,
            locked_at DATETIME,
            locked_by VARCHAR(64),
            usage_count INTEGER DEFAULT 0,
            success_count INTEGER DEFAULT 0,
            fail_count INTEGER DEFAULT 0,
            last_used_at DATETIME,
            last_success_at DATETIME,
            disabled_reason TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    console.log('[DB] 表初始化完成');
}

// ========== 基础操作（同步） ==========

/**
 * 执行查询
 */
function query(sql, params = []) {
    const database = getDb();
    try {
        const stmt = database.prepare(sql);
        return stmt.all(...params);
    } catch (error) {
        console.error(`[DB] 查询失败: ${error.message}`);
        throw error;
    }
}

/**
 * 执行查询，返回单行
 */
function queryOne(sql, params = []) {
    const database = getDb();
    try {
        const stmt = database.prepare(sql);
        return stmt.get(...params);
    } catch (error) {
        console.error(`[DB] 查询失败: ${error.message}`);
        throw error;
    }
}

/**
 * 执行插入并返回自增ID
 */
function insert(sql, params = []) {
    const database = getDb();
    try {
        const stmt = database.prepare(sql);
        const result = stmt.run(...params);
        return result.lastInsertRowid;
    } catch (error) {
        console.error(`[DB] 插入失败: ${error.message}`);
        throw error;
    }
}

/**
 * 执行更新/删除
 */
function execute(sql, params = []) {
    const database = getDb();
    try {
        const stmt = database.prepare(sql);
        const result = stmt.run(...params);
        return result.changes;
    } catch (error) {
        console.error(`[DB] 执行失败: ${error.message}`);
        throw error;
    }
}

// ========== 兼容层（async/await） ==========

async function queryAsync(sql, params = []) {
    return query(sql, params);
}

async function queryOneAsync(sql, params = []) {
    return queryOne(sql, params);
}

async function insertAsync(sql, params = []) {
    return insert(sql, params);
}

async function executeAsync(sql, params = []) {
    return execute(sql, params);
}

async function transactionAsync(callback) {
    const database = getDb();
    return database.transaction(() => callback())();
}

async function close() {
    if (db) {
        db.close();
        db = null;
        console.log('[DB] SQLite 数据库已关闭');
    }
}

function getPool() {
    return getDb();
}

// ========== 具体业务操作 ==========

/**
 * 获取可用的邮箱资产
 */
function getAvailableEmail() {
    const database = getDb();
    // 优先取未注册的邮箱；其次取已注册但 access_token 为空的邮箱
    const stmt = database.prepare(`
        SELECT pe.id, pe.email, pe.password, pe.client_id, pe.refresh_token
        FROM pool_emails pe
        WHERE pe.is_active = 1 AND pe.in_use = 0
          AND (
              pe.registered = 0
              OR NOT EXISTS (SELECT 1 FROM flow1_sessions f1 WHERE f1.email = pe.email AND f1.access_token IS NOT NULL AND f1.access_token != '')
          )
        ORDER BY pe.registered ASC, pe.sort_order ASC, pe.id ASC
        LIMIT 1
    `);
    return stmt.get();
}

async function getAvailableEmailAsync() {
    return getAvailableEmail();
}

/**
 * 锁定邮箱
 */
function lockEmail(email, lockedBy) {
    return execute(`
        UPDATE pool_emails
        SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ?
        WHERE email = ? AND in_use = 0
    `, [lockedBy, email]);
}

async function lockEmailAsync(email, lockedBy) {
    return lockEmail(email, lockedBy);
}

/**
 * 解锁邮箱
 */
function unlockEmail(email) {
    return execute(`
        UPDATE pool_emails
        SET in_use = 0, locked_at = NULL, locked_by = NULL
        WHERE email = ?
    `, [email]);
}

async function unlockEmailAsync(email) {
    return unlockEmail(email);
}

/**
 * 标记邮箱已注册
 */
function markEmailRegistered(email) {
    return execute(`
        UPDATE pool_emails
        SET registered = 1, registered_at = CURRENT_TIMESTAMP, in_use = 0, locked_at = NULL, locked_by = NULL
        WHERE email = ?
    `, [email]);
}

async function markEmailRegisteredAsync(email) {
    return markEmailRegistered(email);
}

/**
 * 获取所有活跃邮箱
 */
function getAllActiveEmails() {
    return query('SELECT * FROM pool_emails WHERE is_active = 1 ORDER BY id');
}

async function getAllActiveEmailsAsync() {
    return getAllActiveEmails();
}

/**
 * 获取所有邮箱（分页）
 */
function getPoolEmails(options = {}) {
    const { isActive, inUse, registered, limit = 100, offset = 0 } = options;
    let sql = 'SELECT * FROM pool_emails WHERE 1=1';
    const params = [];

    if (isActive !== undefined) {
        sql += ' AND is_active = ?';
        params.push(isActive);
    }
    if (inUse !== undefined) {
        sql += ' AND in_use = ?';
        params.push(inUse);
    }
    if (registered !== undefined) {
        sql += ' AND registered = ?';
        params.push(registered);
    }

    sql += ' ORDER BY id ASC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return query(sql, params);
}

async function getPoolEmailsAsync(options) {
    return getPoolEmails(options);
}

/**
 * 批量更新邮箱（upsert）
 */
function upsertPoolEmail(email, password, clientId, refreshToken, options = {}) {
    const { sortOrder = 0 } = options;
    return execute(`
        INSERT INTO pool_emails (email, password, client_id, refresh_token, sort_order, is_active)
        VALUES (?, ?, ?, ?, ?, 1)
        ON CONFLICT(email) DO UPDATE SET
            password = excluded.password,
            client_id = excluded.client_id,
            refresh_token = excluded.refresh_token,
            is_active = 1,
            updated_at = CURRENT_TIMESTAMP
    `, [email.toLowerCase().trim(), password.trim(), clientId.trim(), refreshToken.trim(), sortOrder]);
}

async function upsertPoolEmailAsync(email, password, clientId, refreshToken, options) {
    return upsertPoolEmail(email, password, clientId, refreshToken, options);
}

/**
 * 原子获取并锁定一个可用邮箱
 */
function acquireAvailableEmail(lockedBy) {
    const database = getDb();
    database.prepare(
        "UPDATE pool_emails SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ? WHERE id = (SELECT id FROM pool_emails WHERE is_active = 1 AND in_use = 0 AND registered = 0 ORDER BY sort_order ASC, id ASC LIMIT 1)"
    ).run(lockedBy);
    return database.prepare(
        "SELECT * FROM pool_emails WHERE locked_by = ? ORDER BY locked_at DESC LIMIT 1"
    ).get(lockedBy);
}

async function acquireAvailableEmailAsync(lockedBy) {
    return acquireAvailableEmail(lockedBy);
}

/**
 * 禁用邮箱
 */
function deactivateEmail(email) {
    return execute('UPDATE pool_emails SET is_active = 0, in_use = 0, locked_at = NULL, locked_by = NULL WHERE email = ?', [email]);
}

async function deactivateEmailAsync(email) {
    return deactivateEmail(email);
}

/**
 * 批量禁用邮箱
 */
function deactivateEmails(emails) {
    if (!emails || emails.length === 0) return 0;
    return execute(`UPDATE pool_emails SET is_active = 0, in_use = 0, locked_at = NULL, locked_by = NULL WHERE email IN (${emails.map(() => '?').join(',')})`, emails);
}

async function deactivateEmailsAsync(emails) {
    return deactivateEmails(emails);
}

/**
 * 清除邮箱占用（解锁所有）
 */
function releaseAllEmails() {
    return execute('UPDATE pool_emails SET in_use = 0, locked_at = NULL, locked_by = NULL WHERE in_use = 1');
}

async function releaseAllEmailsAsync() {
    return releaseAllEmails();
}

/**
 * 邮箱资产统计
 */
function getPoolEmailStats() {
    const database = getDb();
    const total = database.prepare('SELECT COUNT(*) as count FROM pool_emails').get();
    const active = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE is_active = 1').get();
    const registered = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE registered = 1').get();
    const available = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE is_active = 1 AND in_use = 0 AND registered = 0').get();
    const inUse = database.prepare('SELECT COUNT(*) as count FROM pool_emails WHERE in_use = 1').get();
    return {
        total: total?.count || 0,
        active: active?.count || 0,
        registered: registered?.count || 0,
        available: available?.count || 0,
        inUse: inUse?.count || 0
    };
}

async function getPoolEmailStatsAsync() {
    return getPoolEmailStats();
}

/**
 * 创建登录会话
 */
function createLoginSession(email, sessionId) {
    return insert(`
        INSERT INTO login_sessions (email, session_id, status, started_at)
        VALUES (?, ?, 'pending', CURRENT_TIMESTAMP)
    `, [email, sessionId]);
}

async function createLoginSessionAsync(email, sessionId) {
    return createLoginSession(email, sessionId);
}

/**
 * 更新会话状态
 */
function updateSessionStatus(sessionId, status, errorMessage = null, errorCode = null) {
    const updates = ['status = ?'];
    const params = [status];

    if (status === 'completed' || status === 'failed') {
        updates.push('completed_at = CURRENT_TIMESTAMP');
    }

    if (errorMessage) {
        updates.push('error_message = ?');
        params.push(errorMessage);
    }

    if (errorCode) {
        updates.push('error_code = ?');
        params.push(errorCode);
    }

    params.push(sessionId);

    return execute(`UPDATE login_sessions SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE session_id = ?`, params);
}

async function updateSessionStatusAsync(sessionId, status, errorMessage, errorCode) {
    return updateSessionStatus(sessionId, status, errorMessage, errorCode);
}

/**
 * 记录登录步骤
 */
function logLoginStep(sessionId, stepName, stepOrder, status, message = null, details = null) {
    return insert(`
        INSERT INTO login_step_logs (session_id, step_name, step_order, status, message, details, started_at)
        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    `, [sessionId, stepName, stepOrder, status, message, details ? JSON.stringify(details) : null]);
}

async function logLoginStepAsync(sessionId, stepName, stepOrder, status, message, details) {
    return logLoginStep(sessionId, stepName, stepOrder, status, message, details);
}

/**
 * 更新步骤状态
 */
function updateStepStatus(sessionId, stepName, status, message = null, details = null) {
    const updates = ['status = ?'];
    const params = [status];

    if (status === 'completed' || status === 'failed') {
        updates.push('completed_at = CURRENT_TIMESTAMP');
        updates.push('duration_ms = (julianday(completed_at) - julianday(started_at)) * 86400000');
    }

    if (message) {
        updates.push('message = ?');
        params.push(message);
    }

    if (details) {
        updates.push('details = ?');
        params.push(JSON.stringify(details));
    }

    params.push(sessionId, stepName);

    return execute(`
        UPDATE login_step_logs SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP
        WHERE session_id = ? AND step_name = ? AND status = 'running'
    `, params);
}

async function updateStepStatusAsync(sessionId, stepName, status, message, details) {
    return updateStepStatus(sessionId, stepName, status, message, details);
}

/**
 * 保存错误快照
 */
function saveErrorSnapshot(sessionId, stepName, errorMessage, errorCode = null, htmlContent = null, screenshotPath = null, extraData = {}) {
    return insert(`
        INSERT INTO error_snapshots (
            session_id, step_name, error_message, error_code,
            html_content, screenshot_path, url, page_title,
            cookies, local_storage, user_agent, viewport, email
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
        sessionId,
        stepName,
        errorMessage,
        errorCode,
        htmlContent,
        screenshotPath,
        extraData.url || null,
        extraData.pageTitle || null,
        extraData.cookies ? JSON.stringify(extraData.cookies) : null,
        extraData.localStorage ? JSON.stringify(extraData.localStorage) : null,
        extraData.userAgent || null,
        extraData.viewport || null,
        extraData.email || null
    ]);
}

async function saveErrorSnapshotAsync(sessionId, stepName, errorMessage, errorCode, htmlContent, screenshotPath, extraData) {
    return saveErrorSnapshot(sessionId, stepName, errorMessage, errorCode, htmlContent, screenshotPath, extraData);
}

/**
 * 记录操作日志
 */
function logOperation(level, source, operation, message = null, details = null, durationMs = null) {
    return insert(`
        INSERT INTO operation_logs (log_level, source, operation, message, details, duration_ms)
        VALUES (?, ?, ?, ?, ?, ?)
    `, [level, source, operation, message, details ? JSON.stringify(details) : null, durationMs]);
}

async function logOperationAsync(level, source, operation, message, details, durationMs) {
    return logOperation(level, source, operation, message, details, durationMs);
}

/**
 * 获取可用的代理
 */
function getAvailableProxy(country = 'US') {
    const database = getDb();
    const stmt = database.prepare(`
        SELECT * FROM proxy_assets
        WHERE status = 'active' AND (country = ? OR country IS NULL)
        ORDER BY RANDOM()
        LIMIT 1
    `);
    return stmt.get(country);
}

async function getAvailableProxyAsync(country) {
    return getAvailableProxy(country);
}

/**
 * 获取可用的手机号
 */
function getAvailablePhone() {
    const database = getDb();
    const stmt = database.prepare(`
        SELECT id, phone, api_key, api_url
        FROM oauth_phones
        WHERE in_use = 0 AND status = '可用'
        ORDER BY id ASC
        LIMIT 1
    `);
    return stmt.get();
}

async function getAvailablePhoneAsync() {
    return getAvailablePhone();
}

/**
 * 锁定手机号
 */
function lockPhone(phone, lockedBy) {
    return execute(`
        UPDATE oauth_phones
        SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ?
        WHERE phone = ? AND in_use = 0
    `, [lockedBy, phone]);
}

async function lockPhoneAsync(phone, lockedBy) {
    return lockPhone(phone, lockedBy);
}

/**
 * 释放手机号
 */
function releasePhone(phone) {
    return execute(`
        UPDATE oauth_phones
        SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1
        WHERE phone = ?
    `, [phone]);
}

async function releasePhoneAsync(phone) {
    return releasePhone(phone);
}

/**
 * 禁用手机号
 */
function disablePhone(phone, reason) {
    return execute(`
        UPDATE oauth_phones
        SET status = '禁用', disabled_reason = ?, updated_at = CURRENT_TIMESTAMP
        WHERE phone = ?
    `, [reason, phone]);
}

async function disablePhoneAsync(phone, reason) {
    return disablePhone(phone, reason);
}

// ========== Flow1 Session 操作 ==========

/**
 * 创建 Flow1 会话记录
 */
function createFlow1Session(email, sessionId, options = {}) {
    return insert(`
        INSERT INTO flow1_sessions (
            session_id, email, status, step, email_status,
            browser_provider, window_id, ws_url,
            proxy_url, proxy_region, proxy_ip,
            client_id, refresh_token,
            created_at, started_at
        ) VALUES (?, ?, 'in_progress', 'init', 'unregistered', ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    `, [
        sessionId,
        email,
        options.browserProvider || 'bitbrowser',
        options.windowId || null,
        options.wsUrl || null,
        options.proxyUrl || null,
        options.proxyRegion || 'US',
        options.proxyIp || null,
        options.clientId || null,
        options.refreshToken || null
    ]);
}

async function createFlow1SessionAsync(email, sessionId, options) {
    return createFlow1Session(email, sessionId, options);
}

/**
 * 更新 Flow1 会话状态
 */
function updateFlow1Session(sessionId, updates = {}) {
    const fields = ['updated_at = CURRENT_TIMESTAMP'];
    const values = [];

    const fieldMap = {
        status: 'status',
        step: 'step',
        windowId: 'window_id',
        wsUrl: 'ws_url',
        proxyIp: 'proxy_ip',
        accessToken: 'access_token',
        refreshTokenResponse: 'refresh_token_response',
        idToken: 'id_token',
        sessionToken: 'session_token',
        expiresAt: 'expires_at',
        expiresIn: 'expires_in',
        userId: 'user_id',
        userName: 'user_name',
        userEmail: 'user_email',
        chatgptAccountId: 'chatgpt_account_id',
        chatgptPlanType: 'chatgpt_plan_type',
        checkoutSessionId: 'checkout_session_id',
        checkoutUrl: 'checkout_url',
        checkoutUiMode: 'checkout_ui_mode',
        checkoutProcessor: 'checkout_processor',
        checkoutStatus: 'checkout_status',
        checkoutExpiresAt: 'checkout_expires_at',
        emailStatus: 'email_status',
        userData: 'user_data',
        paypalLongUrl: 'paypal_long_url',
        cookies: 'cookies',
        localStorage: 'local_storage',
        userAgent: 'user_agent',
        viewport: 'viewport',
        lastError: 'last_error',
        durationMs: 'duration_ms'
    };

    for (const [key, col] of Object.entries(fieldMap)) {
        if (updates[key] !== undefined) {
            fields.push(`${col} = ?`);
            if (key === 'cookies' || key === 'localStorage' || key === 'refreshTokenResponse' || key === 'userData') {
                values.push(typeof updates[key] === 'object' ? JSON.stringify(updates[key]) : updates[key]);
            } else {
                values.push(updates[key]);
            }
        }
    }

    if (updates.status === 'completed' || updates.status === 'failed') {
        fields.push('completed_at = CURRENT_TIMESTAMP');
    }

    if (updates.incrementLoginAttempts) {
        fields.push('login_attempts = login_attempts + 1');
    }
    if (updates.incrementOtpAttempts) {
        fields.push('otp_attempts = otp_attempts + 1');
    }
    if (updates.incrementErrorCount) {
        fields.push('error_count = error_count + 1');
    }

    values.push(sessionId);

    return execute(
        `UPDATE flow1_sessions SET ${fields.join(', ')} WHERE session_id = ?`,
        values
    );
}

async function updateFlow1SessionAsync(sessionId, updates) {
    return updateFlow1Session(sessionId, updates);
}

/**
 * 获取 Flow1 会话
 */
function getFlow1Session(sessionId) {
    return queryOne('SELECT * FROM flow1_sessions WHERE session_id = ?', [sessionId]);
}

async function getFlow1SessionAsync(sessionId) {
    return getFlow1Session(sessionId);
}

/**
 * 保存 Flow1 Session（upsert：根据 email 或 session_id 存在则更新，不存在则插入）
 * 替代已删除的 access_tokens + checkout_sessions 写入
 */
function saveFlow1Session(email, sessionData, sessionId = null, options = {}) {
    const {
        accessToken, refreshToken, idToken, sessionToken,
        expiresAt, expiresIn,
        userId, userName, userEmail,
        chatgptAccountId, chatgptPlanType,
        checkoutSessionId, checkoutUrl, checkoutUiMode,
        checkoutProcessor, checkoutStatus, checkoutExpiresAt,
        paypalLongUrl,
        cookies, localStorage, userAgent, viewport,
        userData,
        emailStatus = 'registered',
        status = 'completed',
        step = 'done'
    } = options;

    const existing = sessionId
        ? queryOne('SELECT id FROM flow1_sessions WHERE session_id = ?', [sessionId])
        : queryOne('SELECT id FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 1', [email]);

    if (existing) {
        return updateFlow1Session(existing.session_id || sessionId, {
            accessToken, refreshTokenResponse: refreshToken, idToken, sessionToken,
            expiresAt, expiresIn,
            userId, userName, userEmail,
            chatgptAccountId, chatgptPlanType,
            checkoutSessionId, checkoutUrl, checkoutUiMode,
            checkoutProcessor, checkoutStatus, checkoutExpiresAt,
            paypalLongUrl,
            cookies, localStorage, userAgent, viewport,
            userData,
            emailStatus,
            status, step
        });
    } else {
        return insert(`
            INSERT INTO flow1_sessions (
                session_id, email, status, step, email_status,
                access_token, refresh_token_response, id_token, session_token,
                expires_at, expires_in,
                user_id, user_name, user_email,
                chatgpt_account_id, chatgpt_plan_type,
                checkout_session_id, checkout_url, checkout_ui_mode,
                checkout_processor, checkout_status, checkout_expires_at,
                paypal_long_url,
                cookies, local_storage, user_agent, viewport,
                user_data,
                created_at, started_at, completed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `, [
            sessionId || `flow1-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            email,
            status, step, emailStatus,
            accessToken || null,
            refreshToken || null,
            idToken || null,
            sessionToken || null,
            expiresAt || null,
            expiresIn || null,
            userId || null,
            userName || null,
            userEmail || null,
            chatgptAccountId || null,
            chatgptPlanType || 'plus',
            checkoutSessionId || null,
            checkoutUrl || null,
            checkoutUiMode || null,
            checkoutProcessor || null,
            checkoutStatus || 'pending',
            checkoutExpiresAt || null,
            paypalLongUrl || null,
            typeof cookies === 'object' ? JSON.stringify(cookies) : (cookies || null),
            typeof localStorage === 'object' ? JSON.stringify(localStorage) : (localStorage || null),
            userAgent || null,
            viewport || null,
            typeof userData === 'object' ? JSON.stringify(userData) : (userData || null)
        ]);
    }
}

async function saveFlow1SessionAsync(email, sessionData, sessionId, options) {
    return saveFlow1Session(email, sessionData, sessionId, options);
}

/**
 * 获取 Flow1 Session（通过 email，获取最新一条）
 */
function getFlow1SessionByEmail(email) {
    return queryOne(
        'SELECT * FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 1',
        [email]
    );
}

async function getFlow1SessionByEmailAsync(email) {
    return getFlow1SessionByEmail(email);
}

/**
 * 获取最新的 Flow1 会话（按 email）
 */
function getLatestFlow1Session(email) {
    return queryOne(
        'SELECT * FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 1',
        [email]
    );
}

/**
 * 获取待完成的 Flow1 会话（access_token 有效但 checkout 未完成）
 */
function getPendingFlow1Session(email) {
    return queryOne(`
        SELECT * FROM flow1_sessions
        WHERE email = ?
          AND status = 'in_progress'
          AND access_token IS NOT NULL
          AND access_token != ''
          AND checkout_session_id IS NULL
        ORDER BY created_at DESC LIMIT 1
    `, [email]);
}

async function getPendingFlow1SessionAsync(email) {
    return getPendingFlow1Session(email);
}

/**
 * 获取未完成的 Flow1 会话列表
 */
function getIncompleteFlow1Sessions() {
    return query(`
        SELECT * FROM flow1_sessions
        WHERE status IN ('in_progress', 'pending')
          AND checkout_session_id IS NULL
        ORDER BY created_at ASC
    `);
}

async function getIncompleteFlow1SessionsAsync() {
    return getIncompleteFlow1Sessions();
}

/**
 * 保存 Flow1 Step 日志
 */
function saveFlow1StepLog(sessionId, stepName, stepOrder, status = 'running', message = null, details = null) {
    return insert(`
        INSERT INTO flow1_step_logs (session_id, step_name, step_order, status, message, details)
        VALUES (?, ?, ?, ?, ?, ?)
    `, [sessionId, stepName, stepOrder, status, message, details ? JSON.stringify(details) : null]);
}

async function saveFlow1StepLogAsync(sessionId, stepName, stepOrder, status, message, details) {
    return saveFlow1StepLog(sessionId, stepName, stepOrder, status, message, details);
}

/**
 * 更新 Flow1 Step 日志
 */
function updateFlow1StepLog(sessionId, stepName, status, message = null, details = null) {
    const fields = ['status = ?', 'updated_at = CURRENT_TIMESTAMP'];
    const values = [status];

    if (status === 'completed' || status === 'failed') {
        fields.push('duration_ms = (julianday(CURRENT_TIMESTAMP) - julianday(created_at)) * 86400000');
    }
    if (message !== null) {
        fields.push('message = ?');
        values.push(message);
    }
    if (details !== null) {
        fields.push('details = ?');
        values.push(typeof details === 'object' ? JSON.stringify(details) : details);
    }

    values.push(sessionId, stepName);

    return execute(`
        UPDATE flow1_step_logs
        SET ${fields.join(', ')}
        WHERE session_id = ? AND step_name = ? AND status = 'running'
    `, values);
}

async function updateFlow1StepLogAsync(sessionId, stepName, status, message, details) {
    return updateFlow1StepLog(sessionId, stepName, status, message, details);
}

/**
 * 获取 Flow1 Step 日志列表
 */
function getFlow1StepLogs(sessionId) {
    return query(
        'SELECT * FROM flow1_step_logs WHERE session_id = ? ORDER BY step_order ASC',
        [sessionId]
    );
}

async function getFlow1StepLogsAsync(sessionId) {
    return getFlow1StepLogs(sessionId);
}

/**
 * 保存浏览器持久化数据（cookies + localStorage）
 */
async function saveBrowserPersistence(sessionId, email, cookies, localStorage, userAgent, viewport) {
    const session = getFlow1Session(sessionId);
    if (!session) return false;

    const updateData = {
        cookies: cookies,
        localStorage: localStorage,
        userAgent: userAgent,
        viewport: viewport
    };

    updateFlow1Session(sessionId, updateData);
    return true;
}

async function saveBrowserPersistenceAsync(sessionId, email, cookies, localStorage, userAgent, viewport) {
    return saveBrowserPersistence(sessionId, email, cookies, localStorage, userAgent, viewport);
}

/**
 * 获取浏览器持久化数据
 */
function getBrowserPersistence(sessionId) {
    const session = queryOne(
        'SELECT cookies, local_storage, user_agent, viewport FROM flow1_sessions WHERE session_id = ?',
        [sessionId]
    );
    if (!session) return null;

    return {
        cookies: session.cookies,
        localStorage: session.local_storage,
        userAgent: session.user_agent,
        viewport: session.viewport
    };
}

async function getBrowserPersistenceAsync(sessionId) {
    return getBrowserPersistence(sessionId);
}

/**
 * 获取所有 Flow1 会话（分页）
 */
function getFlow1Sessions(options = {}) {
    const { status, email, limit = 50, offset = 0 } = options;
    let sql = 'SELECT * FROM flow1_sessions WHERE 1=1';
    const params = [];

    if (status) {
        sql += ' AND status = ?';
        params.push(status);
    }
    if (email) {
        sql += ' AND email = ?';
        params.push(email);
    }

    sql += ' ORDER BY created_at DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return query(sql, params);
}

async function getFlow1SessionsAsync(options) {
    return getFlow1Sessions(options);
}

/**
 * Flow1 会话统计
 */
function getFlow1Stats() {
    const total = queryOne('SELECT COUNT(*) as count FROM flow1_sessions');
    const completed = queryOne("SELECT COUNT(*) as count FROM flow1_sessions WHERE status = 'completed'");
    const failed = queryOne("SELECT COUNT(*) as count FROM flow1_sessions WHERE status = 'failed'");
    const inProgress = queryOne("SELECT COUNT(*) as count FROM flow1_sessions WHERE status = 'in_progress'");
    const withCheckout = queryOne('SELECT COUNT(*) as count FROM flow1_sessions WHERE checkout_session_id IS NOT NULL');

    return {
        total: total?.count || 0,
        completed: completed?.count || 0,
        failed: failed?.count || 0,
        inProgress: inProgress?.count || 0,
        withCheckout: withCheckout?.count || 0
    };
}

async function getFlow1StatsAsync() {
    return getFlow1Stats();
}

/**
 * 完成 Flow1 会话
 */
function completeFlow1Session(sessionId, checkoutData = null) {
    const updates = {
        status: 'completed',
        durationMs: null
    };

    if (checkoutData) {
        updates.checkoutSessionId = checkoutData.checkout_session_id;
        updates.checkoutUrl = checkoutData.url;
        updates.checkoutUiMode = checkoutData.checkout_ui_mode;
        updates.checkoutProcessor = checkoutData.processor_entity;
        updates.checkoutStatus = checkoutData.payment_status || 'pending';
    }

    return updateFlow1Session(sessionId, updates);
}

async function completeFlow1SessionAsync(sessionId, checkoutData) {
    return completeFlow1Session(sessionId, checkoutData);
}

/**
 * 标记 Flow1 会话失败
 */
function failFlow1Session(sessionId, errorMessage) {
    return updateFlow1Session(sessionId, {
        status: 'failed',
        lastError: errorMessage,
        incrementErrorCount: true
    });
}

async function failFlow1SessionAsync(sessionId, errorMessage) {
    return failFlow1Session(sessionId, errorMessage);
}

// ========== PayPal Phone 操作（兼容层）==========

/**
 * 原子获取并锁定一个可用的 PayPal 手机号
 * - 释放超过 5 分钟未使用的手机号
 * - 找到第一个 in_use=0 的手机号并原子锁定
 */
function getAvailablePayPalPhone(country) {
    const database = getDb();
    // 先释放超过 5 分钟锁定的手机
    database.prepare(
        "UPDATE paypal_phones SET in_use = 0, locked_by = NULL, locked_at = NULL WHERE in_use = 1 AND datetime(locked_at, '+5 minutes') < datetime('now')"
    ).run();
    // 原子获取并锁定
    database.prepare(
        "UPDATE paypal_phones SET in_use = 1, locked_at = datetime('now') WHERE id = (SELECT id FROM paypal_phones WHERE in_use = 0 ORDER BY id ASC LIMIT 1)"
    ).run();
    // 返回被锁定的记录
    return database.prepare(
        "SELECT * FROM paypal_phones WHERE in_use = 1 ORDER BY locked_at DESC LIMIT 1"
    ).get();
}

async function getAvailablePayPalPhoneAsync(country) {
    return getAvailablePayPalPhone(country);
}

/**
 * 锁定 PayPal 手机号
 */
function lockPayPalPhone(phone, sessionId) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET in_use = 1, locked_by = ?, locked_at = datetime("now") WHERE phone = ? AND in_use = 0');
    const result = stmt.run(sessionId, phone);
    return result.changes > 0;
}


async function lockPayPalPhoneAsync(phone, lockedBy) {
    return lockPayPalPhone(phone, lockedBy);
}

/**
 * 释放 PayPal 手机号
 */
function releasePayPalPhone(phone) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET in_use = 0, locked_by = NULL, locked_at = NULL WHERE phone = ?');
    return stmt.run(phone);
}


async function releasePayPalPhoneAsync(phone) {
    return releasePayPalPhone(phone);
}

/**
 * 标记 PayPal 手机号成功
 */
function markPayPalPhoneSuccess(phone) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET usage_count = usage_count + 1, in_use = 0, locked_by = NULL, locked_at = NULL WHERE phone = ?');
    return stmt.run(phone);
}


async function markPayPalPhoneSuccessAsync(phone) {
    return markPayPalPhoneSuccess(phone);
}

/**
 * 标记 PayPal 手机号失败
 */
function markPayPalPhoneFailed(phone, reason) {
    const database = getDb();
    const stmt = database.prepare('UPDATE paypal_phones SET in_use = 0, locked_by = NULL WHERE phone = ?');
    return stmt.run(phone);
}


async function markPayPalPhoneFailedAsync(phone, reason) {
    return markPayPalPhoneFailed(phone, reason);
}

/**
 * 获取所有 PayPal 手机号
 */
function getAllPayPalPhones() {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM paypal_phones ORDER BY id');
    return stmt.all();
}

async function getAllPayPalPhonesAsync() {
    return getAllPayPalPhones();
}

// ========== SMS 验证记录操作 ==========

function saveSmsVerification(data) {
    const database = getDb();
    const stmt = database.prepare(`
        INSERT INTO sms_verification_logs (phone, phone_type, session_id, status)
        VALUES (?, ?, ?, 'pending')
    `);
    const result = stmt.run(data.phone, data.phone_type || 'paypal', data.session_id);
    return result.lastInsertRowid;
}

async function saveSmsVerificationAsync(data) {
    return saveSmsVerification(data);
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

async function updateSmsVerificationAsync(id, data) {
    return updateSmsVerification(id, data);
}

function getLatestSmsVerification(phone) {
    const database = getDb();
    const stmt = database.prepare('SELECT * FROM sms_verification_logs WHERE phone = ? ORDER BY created_at DESC LIMIT 1');
    return stmt.get(phone);
}

async function getLatestSmsVerificationAsync(phone) {
    return getLatestSmsVerification(phone);
}

// ========== OAuth Phone 操作（基于 oauth_phones）==========

function getAvailableOAuthPhone(country = null) {
    const database = getDb();
    let sql = 'SELECT id, phone, api_key, api_url FROM oauth_phones WHERE in_use = 0 AND is_active = 1 AND (status = ? OR status = ?)';
    const params = ['可用', 'active'];
    if (country) {
        sql += ' AND country = ?';
        params.push(country);
    }
    sql += ' ORDER BY id ASC LIMIT 1';
    const stmt = database.prepare(sql);
    return stmt.get(...params);
}

async function getAvailableOAuthPhoneAsync(country) {
    return getAvailableOAuthPhone(country);
}

function lockOAuthPhone(phone, lockedBy) {
    return execute(
        'UPDATE oauth_phones SET in_use = 1, locked_at = CURRENT_TIMESTAMP, locked_by = ? WHERE phone = ? AND in_use = 0',
        [lockedBy, phone]
    );
}

async function lockOAuthPhoneAsync(phone, lockedBy) {
    return lockOAuthPhone(phone, lockedBy);
}

function releaseOAuthPhone(phone) {
    return execute(
        'UPDATE oauth_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1 WHERE phone = ?',
        [phone]
    );
}

async function releaseOAuthPhoneAsync(phone) {
    return releaseOAuthPhone(phone);
}

function markOAuthPhoneSuccess(phone) {
    const database = getDb();
    const stmt = database.prepare(
        'UPDATE oauth_phones SET success_count = success_count + 1, last_success_at = CURRENT_TIMESTAMP, in_use = 0, locked_at = NULL, locked_by = NULL WHERE phone = ?'
    );
    return stmt.run(phone);
}

async function markOAuthPhoneSuccessAsync(phone) {
    return markOAuthPhoneSuccess(phone);
}

function markOAuthPhoneFailed(phone, reason) {
    const database = getDb();
    const stmt = database.prepare('UPDATE oauth_phones SET fail_count = fail_count + 1, disabled_reason = ? WHERE phone = ?');
    return stmt.run(reason, phone);
}

async function markOAuthPhoneFailedAsync(phone, reason) {
    return markOAuthPhoneFailed(phone, reason);
}

// ========== Phone 统计 ==========

function getPayPalPhoneStats() {
    const database = getDb();
    const total = database.prepare('SELECT COUNT(*) as count FROM paypal_phones').get();
    const available = database.prepare("SELECT COUNT(*) as count FROM paypal_phones WHERE in_use = 0 AND status = '正常'").get();
    const inUse = database.prepare('SELECT COUNT(*) as count FROM paypal_phones WHERE in_use = 1').get();
    const success = database.prepare('SELECT COUNT(*) as count FROM paypal_phones WHERE success_count > 0').get();
    const failed = database.prepare('SELECT COUNT(*) as count FROM paypal_phones WHERE fail_count > 0').get();
    return {
        total: total?.count || 0,
        available: available?.count || 0,
        inUse: inUse?.count || 0,
        success: success?.count || 0,
        failed: failed?.count || 0
    };
}

function getOAuthPhoneStats() {
    const database = getDb();
    const total = database.prepare('SELECT COUNT(*) as count FROM oauth_phones WHERE is_active = 1').get();
    const available = database.prepare('SELECT COUNT(*) as count FROM oauth_phones WHERE in_use = 0 AND is_active = 1 AND (status = ? OR status = ?)').get('可用', 'active');
    const inUse = database.prepare('SELECT COUNT(*) as count FROM oauth_phones WHERE in_use = 1').get();
    const success = database.prepare('SELECT COUNT(*) as count FROM oauth_phones WHERE success_count > 0').get();
    const failed = database.prepare('SELECT COUNT(*) as count FROM oauth_phones WHERE fail_count > 0').get();
    return {
        total: total?.count || 0,
        available: available?.count || 0,
        inUse: inUse?.count || 0,
        success: success?.count || 0,
        failed: failed?.count || 0
    };
}

function getSmsVerification(phone, phoneType = null) {
    const database = getDb();
    if (phoneType) {
        return database.prepare('SELECT * FROM sms_verification_logs WHERE phone = ? AND phone_type = ? ORDER BY created_at DESC LIMIT 1').get(phone, phoneType);
    }
    return database.prepare('SELECT * FROM sms_verification_logs WHERE phone = ? ORDER BY created_at DESC LIMIT 1').get(phone);
}

// ========== 初始化 ==========

initTables();

// ========== 导出 ==========

module.exports = {
    // 内部使用
    DB_PATH,

    // 连接管理
    getDb,
    getPool,

    // 基础操作
    query,
    queryOne,
    insert,
    execute,
    transaction: transactionAsync,
    close,
    getPool,
    initTables,

    // 兼容异步方法
    queryAsync,
    queryOneAsync,
    insertAsync,
    executeAsync,

    // 邮箱操作
    getAvailableEmail,
    lockEmail,
    unlockEmail,
    markEmailRegistered,
    getAvailableEmailAsync,
    lockEmailAsync,
    unlockEmailAsync,
    markEmailRegisteredAsync,

    // 邮箱资产操作
    getAllActiveEmails,
    getAllActiveEmailsAsync,
    getPoolEmails,
    getPoolEmailsAsync,
    upsertPoolEmail,
    upsertPoolEmailAsync,
    acquireAvailableEmail,
    acquireAvailableEmailAsync,
    deactivateEmail,
    deactivateEmailAsync,
    deactivateEmails,
    deactivateEmailsAsync,
    releaseAllEmails,
    releaseAllEmailsAsync,
    getPoolEmailStats,
    getPoolEmailStatsAsync,

    // 会话操作
    createLoginSession,
    updateSessionStatus,
    logLoginStep,
    updateStepStatus,
    createLoginSessionAsync,
    updateSessionStatusAsync,
    logLoginStepAsync,
    updateStepStatusAsync,

    // 错误追踪
    saveErrorSnapshot,
    logOperation,
    saveErrorSnapshotAsync,
    logOperationAsync,

    // 代理操作
    getAvailableProxy,
    getAvailableProxyAsync,

    // 手机号操作
    getAvailablePhone,
    lockPhone,
    releasePhone,
    disablePhone,
    getAvailablePhoneAsync,
    lockPhoneAsync,
    releasePhoneAsync,
    disablePhoneAsync,

    // OAuth 手机号操作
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

    // Phone 统计
    getPayPalPhoneStats,
    getOAuthPhoneStats,
    getSmsVerification,

    // PayPal Phone 操作
    getAvailablePayPalPhone,
    lockPayPalPhone,
    releasePayPalPhone,
    markPayPalPhoneSuccess,
    markPayPalPhoneFailed,
    getAllPayPalPhones,
    getAvailablePayPalPhoneAsync,
    lockPayPalPhoneAsync,
    releasePayPalPhoneAsync,
    markPayPalPhoneSuccessAsync,
    markPayPalPhoneFailedAsync,
    getAllPayPalPhonesAsync,

    // SMS 验证记录
    saveSmsVerification,
    updateSmsVerification,
    getLatestSmsVerification,
    saveSmsVerificationAsync,
    updateSmsVerificationAsync,
    getLatestSmsVerificationAsync,

    // ===== Flow1 会话操作（第一个流程：登录 → Session → Checkout → PayPal链接） =====
    createFlow1Session,
    updateFlow1Session,
    saveFlow1Session,
    getFlow1Session,
    getFlow1SessionByEmail,
    getLatestFlow1Session,
    getPendingFlow1Session,
    getIncompleteFlow1Sessions,
    saveFlow1StepLog,
    updateFlow1StepLog,
    getFlow1StepLogs,
    saveBrowserPersistence,
    getBrowserPersistence,
    getFlow1Sessions,
    getFlow1Stats,
    completeFlow1Session,
    failFlow1Session,

    // Async versions
    createFlow1SessionAsync,
    updateFlow1SessionAsync,
    saveFlow1SessionAsync,
    getFlow1SessionAsync,
    getFlow1SessionByEmailAsync,
    getPendingFlow1SessionAsync,
    getIncompleteFlow1SessionsAsync,
    saveFlow1StepLogAsync,
    updateFlow1StepLogAsync,
    getFlow1StepLogsAsync,
    saveBrowserPersistenceAsync,
    getBrowserPersistenceAsync,
    getFlow1SessionsAsync,
    getFlow1StatsAsync,
    completeFlow1SessionAsync,
    failFlow1SessionAsync
};

/**
 * 本地 MySQL 数据库操作模块
 * 用于存储邮箱凭证、登录日志、AccessToken 等
 *
 * 功能:
 * - 数据库连接池管理
 * - 邮箱资产操作
 * - 登录会话管理
 * - Token 存储
 * - 错误快照记录
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

// 数据库配置
const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_app',
    password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: process.env.DB_NAME || 'plus_papay',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0
};

// 连接池
let pool = null;

/**
 * 获取数据库连接池
 */
function getPool() {
    if (!pool) {
        pool = mysql.createPool(DB_CONFIG);
        console.log(`[DB] 数据库连接池已创建: ${DB_CONFIG.host}:${DB_CONFIG.port}/${DB_CONFIG.database}`);
    }
    return pool;
}

/**
 * 执行查询
 */
async function query(sql, params = []) {
    const pool = getPool();
    try {
        const [rows] = await pool.execute(sql, params);
        return rows;
    } catch (error) {
        console.error(`[DB] 查询失败: ${error.message}`);
        throw error;
    }
}

/**
 * 执行插入并返回自增ID
 */
async function insert(sql, params = []) {
    const pool = getPool();
    try {
        const [result] = await pool.execute(sql, params);
        return result.insertId;
    } catch (error) {
        console.error(`[DB] 插入失败: ${error.message}`);
        throw error;
    }
}

/**
 * 执行更新/删除
 */
async function execute(sql, params = []) {
    const pool = getPool();
    try {
        const [result] = await pool.execute(sql, params);
        return result.affectedRows;
    } catch (error) {
        console.error(`[DB] 执行失败: ${error.message}`);
        throw error;
    }
}

/**
 * 事务执行
 */
async function transaction(callback) {
    const pool = getPool();
    const connection = await pool.getConnection();
    await connection.beginTransaction();
    
    try {
        const result = await callback(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

/**
 * 关闭连接池
 */
async function close() {
    if (pool) {
        await pool.end();
        pool = null;
        console.log('[DB] 数据库连接池已关闭');
    }
}

// ==================== 具体业务操作 ====================

/**
 * 获取可用的邮箱资产
 */
async function getAvailableEmail() {
    const rows = await query(`
        SELECT id, email, password, client_id, refresh_token
        FROM pool_emails
        WHERE is_active = 1 AND in_use = 0 AND registered = 0
        ORDER BY sort_order ASC, id ASC
        LIMIT 1
        FOR UPDATE
    `);
    return rows.length > 0 ? rows[0] : null;
}

/**
 * 锁定邮箱
 */
async function lockEmail(email, lockedBy) {
    return await execute(`
        UPDATE pool_emails
        SET in_use = 1, locked_at = NOW(), locked_by = ?
        WHERE email = ? AND in_use = 0
    `, [lockedBy, email]);
}

/**
 * 解锁邮箱
 */
async function unlockEmail(email) {
    return await execute(`
        UPDATE pool_emails
        SET in_use = 0, locked_at = NULL, locked_by = NULL
        WHERE email = ?
    `, [email]);
}

/**
 * 标记邮箱已注册
 */
async function markEmailRegistered(email) {
    return await execute(`
        UPDATE pool_emails
        SET registered = 1, registered_at = NOW(), in_use = 0, locked_at = NULL, locked_by = NULL
        WHERE email = ?
    `, [email]);
}

/**
 * 创建登录会话
 */
async function createLoginSession(email, sessionId) {
    return await insert(`
        INSERT INTO login_sessions (email, session_id, status, started_at)
        VALUES (?, ?, 'pending', NOW())
    `, [email, sessionId]);
}

/**
 * 更新会话状态
 */
async function updateSessionStatus(sessionId, status, errorMessage = null, errorCode = null) {
    const updates = ['status = ?'];
    const params = [status];
    
    if (status === 'completed' || status === 'failed') {
        updates.push('completed_at = NOW()');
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
    
    return await execute(`
        UPDATE login_sessions SET ${updates.join(', ')} WHERE session_id = ?
    `, params);
}

/**
 * 记录登录步骤
 */
async function logLoginStep(sessionId, stepName, stepOrder, status, message = null, details = null) {
    return await insert(`
        INSERT INTO login_step_logs (session_id, step_name, step_order, status, message, details, started_at)
        VALUES (?, ?, ?, ?, ?, ?, NOW())
    `, [sessionId, stepName, stepOrder, status, message, details ? JSON.stringify(details) : null]);
}

/**
 * 更新步骤状态
 */
async function updateStepStatus(sessionId, stepName, status, message = null, details = null) {
    const updates = ['status = ?'];
    const params = [status];
    
    if (status === 'completed' || status === 'failed') {
        updates.push('completed_at = NOW()');
        updates.push('duration_ms = TIMESTAMPDIFF(MICROSECOND, started_at, NOW()) / 1000');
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
    
    return await execute(`
        UPDATE login_step_logs SET ${updates.join(', ')}
        WHERE session_id = ? AND step_name = ? AND status = 'running'
    `, params);
}

/**
 * 保存 AccessToken
 */
async function saveAccessToken(email, tokenData, sessionId = null) {
    const expiresAt = tokenData.expires_in
        ? new Date(Date.now() + tokenData.expires_in * 1000)
        : null;
    
    // 解码 JWT 获取账户信息
    let accountId = null;
    let userId = null;
    let planType = 'plus';
    
    try {
        if (tokenData.access_token) {
            const payload = tokenData.access_token.split('.')[1];
            const decoded = JSON.parse(Buffer.from(payload, 'base64').toString());
            accountId = decoded?.['https://api.openai.com/auth']?.chatgpt_account_id || null;
            userId = decoded?.['https://api.openai.com/auth']?.chatgpt_user_id || null;
            planType = decoded?.['https://api.openai.com/auth']?.chatgpt_plan_type || 'plus';
        }
    } catch (e) {
        console.warn('[DB] 解析 token 失败:', e.message);
    }
    
    return await execute(`
        INSERT INTO access_tokens (
            email, access_token, refresh_token, id_token, token_type,
            expires_in, expires_at, account_id, user_id, plan_type,
            raw_response, session_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            access_token = VALUES(access_token),
            refresh_token = VALUES(refresh_token),
            id_token = VALUES(id_token),
            token_type = VALUES(token_type),
            expires_in = VALUES(expires_in),
            expires_at = VALUES(expires_at),
            account_id = VALUES(account_id),
            user_id = VALUES(user_id),
            plan_type = VALUES(plan_type),
            raw_response = VALUES(raw_response),
            session_id = VALUES(session_id),
            updated_at = NOW()
    `, [
        email,
        tokenData.access_token,
        tokenData.refresh_token || null,
        tokenData.id_token || null,
        tokenData.token_type || 'Bearer',
        tokenData.expires_in || null,
        expiresAt,
        accountId,
        userId,
        planType,
        JSON.stringify(tokenData),
        sessionId
    ]);
}

/**
 * 获取 AccessToken
 */
async function getAccessToken(email) {
    const rows = await query(`
        SELECT * FROM access_tokens WHERE email = ? LIMIT 1
    `, [email]);
    return rows.length > 0 ? rows[0] : null;
}

/**
 * 保存错误快照
 */
async function saveErrorSnapshot(sessionId, stepName, errorMessage, errorCode = null, htmlContent = null, screenshotPath = null, extraData = {}) {
    return await insert(`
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

/**
 * 记录操作日志
 */
async function logOperation(level, source, operation, message = null, details = null, durationMs = null) {
    return await insert(`
        INSERT INTO operation_logs (log_level, source, operation, message, details, duration_ms)
        VALUES (?, ?, ?, ?, ?, ?)
    `, [level, source, operation, message, details ? JSON.stringify(details) : null, durationMs]);
}

/**
 * 获取可用的代理
 */
async function getAvailableProxy(country = 'US') {
    const rows = await query(`
        SELECT * FROM proxy_assets
        WHERE status = 'active' AND (country = ? OR country IS NULL)
        ORDER BY RAND()
        LIMIT 1
    `, [country]);
    return rows.length > 0 ? rows[0] : null;
}

// ==================== PayPal 手机号操作 ====================

/**
 * 从 URL 中提取 key
 */
function extractKeyFromUrl(url) {
    if (!url) return '';
    try {
        const match = url.match(/[?&]key=([^&\s]+)/);
        return match ? match[1] : '';
    } catch {
        return '';
    }
}

/**
 * 获取可用的 PayPal 手机号
 * 自动处理两种模式：
 * 1. 独立的 sms_api_key 字段
 * 2. 嵌入在 api_url 中的 key 参数
 */
async function getAvailablePayPalPhone(country = null) {
    let sql = `
        SELECT id, phone, phone_prefix, sms_api_key, api_url, country,
               COALESCE(NULLIF(sms_api_key, ''), 
                   SUBSTRING_INDEX(SUBSTRING_INDEX(api_url, 'key=', -1), '&', 1)) as api_key
        FROM paypal_phones
        WHERE in_use = 0 AND (status = '正常' OR status = '可用')
    `;
    const params = [];
    
    if (country) {
        sql += ' AND country = ?';
        params.push(country);
    }
    
    sql += ' ORDER BY success_count DESC, id ASC LIMIT 1 FOR UPDATE';
    
    const rows = await query(sql, params);
    if (rows.length > 0) {
        const row = rows[0];
        // 如果数据库提取失败，尝试代码提取
        if (!row.api_key) {
            row.api_key = extractKeyFromUrl(row.api_url);
        }
        return row;
    }
    return null;
}

/**
 * 锁定 PayPal 手机号
 */
async function lockPayPalPhone(phone, lockedBy) {
    return await execute(`
        UPDATE paypal_phones
        SET in_use = 1, locked_at = NOW(), locked_by = ?
        WHERE phone = ? AND in_use = 0
    `, [lockedBy, phone]);
}

/**
 * 释放 PayPal 手机号
 */
async function releasePayPalPhone(phone) {
    return await execute(`
        UPDATE paypal_phones
        SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1
        WHERE phone = ?
    `, [phone]);
}

/**
 * 标记 PayPal 手机号使用成功
 */
async function markPayPalPhoneSuccess(phone) {
    return await execute(`
        UPDATE paypal_phones
        SET in_use = 0, locked_at = NULL, locked_by = NULL,
            usage_count = usage_count + 1,
            success_count = success_count + 1,
            last_used_at = NOW(),
            last_success_at = NOW(),
            status = '可用'
        WHERE phone = ?
    `, [phone]);
}

/**
 * 标记 PayPal 手机号使用失败
 */
async function markPayPalPhoneFailed(phone, reason = null) {
    const sql = reason
        ? `UPDATE paypal_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1, fail_count = fail_count + 1, last_used_at = NOW(), status = '禁用', disabled_reason = ? WHERE phone = ?`
        : `UPDATE paypal_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1, fail_count = fail_count + 1, last_used_at = NOW() WHERE phone = ?`;
    
    return await execute(sql, reason ? [reason, phone] : [phone]);
}

/**
 * 保存 PayPal 手机号
 */
async function savePayPalPhone(phoneData) {
    const {
        phone,
        phone_prefix = '+44',
        api_key,
        api_url,
        country = 'gb'
    } = phoneData;
    
    return await execute(`
        INSERT INTO paypal_phones (phone, phone_prefix, sms_api_key, api_url, country)
        VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            phone_prefix = VALUES(phone_prefix),
            sms_api_key = VALUES(sms_api_key),
            api_url = VALUES(api_url),
            country = VALUES(country),
            updated_at = NOW()
    `, [phone, phone_prefix, api_key, api_url, country]);
}

/**
 * 获取 PayPal 手机号统计
 */
async function getPayPalPhoneStats() {
    const rows = await query(`
        SELECT 
            status,
            COUNT(*) as count,
            SUM(usage_count) as total_usage,
            SUM(success_count) as total_success,
            SUM(fail_count) as total_fail
        FROM paypal_phones
        GROUP BY status
    `);
    return rows;
}

// ==================== OAuth 手机号操作 ====================

/**
 * 获取可用的 OAuth 手机号
 */
async function getAvailableOAuthPhone(country = null) {
    let sql = `
        SELECT id, phone, phone_prefix, api_key, api_url, country
        FROM oauth_phones
        WHERE in_use = 0 AND (status = '正常' OR status = '可用')
    `;
    const params = [];
    
    if (country) {
        sql += ' AND country = ?';
        params.push(country);
    }
    
    sql += ' ORDER BY success_count DESC, id ASC LIMIT 1 FOR UPDATE';
    
    const rows = await query(sql, params);
    return rows.length > 0 ? rows[0] : null;
}

/**
 * 锁定 OAuth 手机号
 */
async function lockOAuthPhone(phone, lockedBy) {
    return await execute(`
        UPDATE oauth_phones
        SET in_use = 1, locked_at = NOW(), locked_by = ?
        WHERE phone = ? AND in_use = 0
    `, [lockedBy, phone]);
}

/**
 * 释放 OAuth 手机号
 */
async function releaseOAuthPhone(phone) {
    return await execute(`
        UPDATE oauth_phones
        SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1
        WHERE phone = ?
    `, [phone]);
}

/**
 * 标记 OAuth 手机号使用成功
 */
async function markOAuthPhoneSuccess(phone) {
    return await execute(`
        UPDATE oauth_phones
        SET in_use = 0, locked_at = NULL, locked_by = NULL,
            usage_count = usage_count + 1,
            success_count = success_count + 1,
            last_used_at = NOW(),
            last_success_at = NOW(),
            status = '可用'
        WHERE phone = ?
    `, [phone]);
}

/**
 * 标记 OAuth 手机号使用失败
 */
async function markOAuthPhoneFailed(phone, reason = null) {
    const sql = reason
        ? `UPDATE oauth_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1, fail_count = fail_count + 1, last_used_at = NOW(), status = '禁用', disabled_reason = ? WHERE phone = ?`
        : `UPDATE oauth_phones SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1, fail_count = fail_count + 1, last_used_at = NOW() WHERE phone = ?`;
    
    return await execute(sql, reason ? [reason, phone] : [phone]);
}

/**
 * 保存 OAuth 手机号
 */
async function saveOAuthPhone(phoneData) {
    const {
        phone,
        phone_prefix = '+1',
        api_key,
        api_url,
        country = 'us'
    } = phoneData;
    
    return await execute(`
        INSERT INTO oauth_phones (phone, phone_prefix, api_key, api_url, country)
        VALUES (?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            phone_prefix = VALUES(phone_prefix),
            api_key = VALUES(api_key),
            api_url = VALUES(api_url),
            country = VALUES(country),
            updated_at = NOW()
    `, [phone, phone_prefix, api_key, api_url, country]);
}

/**
 * 获取 OAuth 手机号统计
 */
async function getOAuthPhoneStats() {
    const rows = await query(`
        SELECT 
            status,
            COUNT(*) as count,
            SUM(usage_count) as total_usage,
            SUM(success_count) as total_success,
            SUM(fail_count) as total_fail
        FROM oauth_phones
        GROUP BY status
    `);
    return rows;
}

// ==================== 验证码记录操作 ====================

/**
 * 保存验证码记录
 */
async function saveSmsVerification(verificationData) {
    const {
        phone,
        phone_type = 'paypal',
        session_id = null,
        request_id = null,
        code = null,
        status = 'pending',
        error_message = null,
        duration_ms = null
    } = verificationData;
    
    return await insert(`
        INSERT INTO sms_verification_logs (phone, phone_type, session_id, request_id, code, status, error_message, duration_ms)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [phone, phone_type, session_id, request_id, code, status, error_message, duration_ms]);
}

/**
 * 更新验证码记录
 */
async function updateSmsVerification(id, updates = {}) {
    const fields = [];
    const params = [];
    
    if (updates.code !== undefined) {
        fields.push('code = ?');
        params.push(updates.code);
    }
    if (updates.status !== undefined) {
        fields.push('status = ?');
        params.push(updates.status);
    }
    if (updates.error_message !== undefined) {
        fields.push('error_message = ?');
        params.push(updates.error_message);
    }
    if (updates.duration_ms !== undefined) {
        fields.push('duration_ms = ?');
        params.push(updates.duration_ms);
    }
    if (updates.code_expired_at !== undefined) {
        fields.push('code_expired_at = ?');
        params.push(updates.code_expired_at);
    }
    
    if (fields.length === 0) return 0;
    
    params.push(id);
    return await execute(`UPDATE sms_verification_logs SET ${fields.join(', ')} WHERE id = ?`, params);
}

/**
 * 获取验证码记录
 */
async function getSmsVerification(phone, phoneType = null) {
    let sql = 'SELECT * FROM sms_verification_logs WHERE phone = ?';
    const params = [phone];
    
    if (phoneType) {
        sql += ' AND phone_type = ?';
        params.push(phoneType);
    }
    
    sql += ' ORDER BY created_at DESC LIMIT 1';
    
    const rows = await query(sql, params);
    return rows.length > 0 ? rows[0] : null;
}

module.exports = {
    // 基础操作
    query,
    insert,
    execute,
    transaction,
    close,
    getPool,
    
    // 邮箱操作
    getAvailableEmail,
    lockEmail,
    unlockEmail,
    markEmailRegistered,
    
    // 会话操作
    createLoginSession,
    updateSessionStatus,
    logLoginStep,
    updateStepStatus,
    
    // Token 操作
    saveAccessToken,
    getAccessToken,
    
    // 错误追踪
    saveErrorSnapshot,
    logOperation,
    
    // 代理操作
    getAvailableProxy,
    
    // PayPal 手机号操作
    getAvailablePayPalPhone,
    lockPayPalPhone,
    releasePayPalPhone,
    markPayPalPhoneSuccess,
    markPayPalPhoneFailed,
    savePayPalPhone,
    getPayPalPhoneStats,
    
    // OAuth 手机号操作
    getAvailableOAuthPhone,
    lockOAuthPhone,
    releaseOAuthPhone,
    markOAuthPhoneSuccess,
    markOAuthPhoneFailed,
    saveOAuthPhone,
    getOAuthPhoneStats,
    
    // 验证码记录操作
    saveSmsVerification,
    updateSmsVerification,
    getSmsVerification
};

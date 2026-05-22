/**
 * 数据库连接模块
 * 使用 mysql2/promise 连接本地 MySQL 数据库
 */

const mysql = require('mysql2/promise');

// 数据库配置
const DB_CONFIG = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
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
            expires_in, expires_at, chatgpt_account_id, chatgpt_user_id, chatgpt_plan_type,
            sub, user_data, session_id
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            access_token = VALUES(access_token),
            refresh_token = VALUES(refresh_token),
            id_token = VALUES(id_token),
            token_type = VALUES(token_type),
            expires_in = VALUES(expires_in),
            expires_at = VALUES(expires_at),
            chatgpt_account_id = VALUES(chatgpt_account_id),
            chatgpt_user_id = VALUES(chatgpt_user_id),
            chatgpt_plan_type = VALUES(chatgpt_plan_type),
            sub = VALUES(sub),
            user_data = VALUES(user_data),
            session_id = VALUES(session_id),
            updated_at = NOW()
    `, [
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

/**
 * 获取可用的手机号
 */
async function getAvailablePhone() {
    const rows = await query(`
        SELECT id, phone, api_key, api_url
        FROM auth_phone_assets
        WHERE in_use = 0 AND status = '可用'
        ORDER BY id ASC
        LIMIT 1
        FOR UPDATE
    `);
    return rows.length > 0 ? rows[0] : null;
}

/**
 * 锁定手机号
 */
async function lockPhone(phone, lockedBy) {
    return await execute(`
        UPDATE auth_phone_assets
        SET in_use = 1, locked_at = NOW(), locked_by = ?
        WHERE phone = ? AND in_use = 0
    `, [lockedBy, phone]);
}

/**
 * 释放手机号
 */
async function releasePhone(phone) {
    return await execute(`
        UPDATE auth_phone_assets
        SET in_use = 0, locked_at = NULL, locked_by = NULL, usage_count = usage_count + 1
        WHERE phone = ?
    `, [phone]);
}

/**
 * 禁用手机号
 */
async function disablePhone(phone, reason) {
    return await execute(`
        UPDATE auth_phone_assets
        SET status = '禁用', disabled_reason = ?, updated_at = NOW()
        WHERE phone = ?
    `, [reason, phone]);
}

/**
 * 保存 Checkout Session
 */
async function saveCheckoutSession(email, checkoutData) {
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30分钟后过期
    
    return await execute(`
        INSERT INTO checkout_sessions (
            email, checkout_session_id, paypal_url, ui_mode, 
            processor_entity, payment_status, status, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
            paypal_url = VALUES(paypal_url),
            ui_mode = VALUES(ui_mode),
            processor_entity = VALUES(processor_entity),
            payment_status = VALUES(payment_status),
            status = VALUES(status),
            expires_at = VALUES(expires_at),
            updated_at = NOW()
    `, [
        email,
        checkoutData.checkout_session_id,
        checkoutData.url,
        checkoutData.ui_mode,
        checkoutData.processor_entity,
        checkoutData.payment_status || 'unpaid',
        'pending',
        expiresAt
    ]);
}

/**
 * 获取可用的 Checkout Session
 */
async function getAvailableCheckoutSession(email) {
    const rows = await query(`
        SELECT * FROM checkout_sessions 
        WHERE email = ? AND status = 'pending' AND expires_at > NOW()
        ORDER BY created_at DESC LIMIT 1
    `, [email]);
    return rows.length > 0 ? rows[0] : null;
}

/**
 * 更新 Checkout Session 状态
 */
async function updateCheckoutSessionStatus(checkoutSessionId, status) {
    return await execute(`
        UPDATE checkout_sessions 
        SET status = ?, updated_at = NOW()
        WHERE checkout_session_id = ?
    `, [status, checkoutSessionId]);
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
    
    // 手机号操作
    getAvailablePhone,
    lockPhone,
    releasePhone,
    disablePhone,
    
    // Checkout Session 操作
    saveCheckoutSession,
    getAvailableCheckoutSession,
    updateCheckoutSessionStatus
};

-- GPT 登录系统数据库表结构
-- 用于存储邮箱凭证、登录日志、AccessToken 等

-- ============================================
-- 1. 邮箱资产表 (wyx66 API 凭证)
-- ============================================
CREATE TABLE IF NOT EXISTS pool_emails (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL COMMENT '邮箱地址',
    password VARCHAR(512) NOT NULL DEFAULT '' COMMENT '邮箱密码',
    client_id VARCHAR(128) NOT NULL DEFAULT '' COMMENT 'wyx66 API client_id',
    refresh_token TEXT NULL COMMENT 'wyx66 API refresh_token',
    registered TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否已注册',
    registered_at TIMESTAMP NULL DEFAULT NULL COMMENT '注册时间',
    in_use TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否正在使用',
    locked_at TIMESTAMP NULL DEFAULT NULL COMMENT '锁定时间',
    locked_by VARCHAR(64) NULL DEFAULT NULL COMMENT '锁定者',
    sort_order INT NOT NULL DEFAULT 0 COMMENT '排序',
    is_active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '是否激活',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_pool_emails_email (email),
    KEY idx_pool_emails_pick (registered, is_active, in_use, locked_at, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 2. 登录会话表
-- ============================================
CREATE TABLE IF NOT EXISTS login_sessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL COMMENT '邮箱地址',
    session_id VARCHAR(64) NOT NULL COMMENT '会话ID',
    status VARCHAR(32) NOT NULL DEFAULT 'pending' COMMENT '状态: pending/in_progress/completed/failed',
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '开始时间',
    completed_at TIMESTAMP NULL DEFAULT NULL COMMENT '完成时间',
    error_message TEXT NULL COMMENT '错误信息',
    error_code VARCHAR(64) NULL COMMENT '错误代码',
    retry_count INT NOT NULL DEFAULT 0 COMMENT '重试次数',
    browser_window_id VARCHAR(128) NULL COMMENT 'BitBrowser 窗口ID',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_login_sessions_session (session_id),
    KEY idx_login_sessions_email (email),
    KEY idx_login_sessions_status (status),
    KEY idx_login_sessions_started (started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 3. 登录步骤日志表
-- ============================================
CREATE TABLE IF NOT EXISTS login_step_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    session_id VARCHAR(64) NOT NULL COMMENT '会话ID',
    step_name VARCHAR(64) NOT NULL COMMENT '步骤名称',
    step_order INT NOT NULL DEFAULT 0 COMMENT '步骤顺序',
    status VARCHAR(32) NOT NULL DEFAULT 'pending' COMMENT '状态: pending/running/completed/failed/skipped',
    message TEXT NULL COMMENT '日志信息',
    details JSON NULL COMMENT '详细信息',
    started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP NULL DEFAULT NULL,
    duration_ms INT NULL COMMENT '耗时毫秒',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_login_step_logs_session (session_id),
    KEY idx_login_step_logs_order (step_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 4. AccessToken 存储表 (最终产物)
-- ============================================
CREATE TABLE IF NOT EXISTS access_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(255) NOT NULL COMMENT '邮箱地址',
    access_token TEXT NOT NULL COMMENT 'Access Token',
    refresh_token TEXT NULL COMMENT 'Refresh Token',
    id_token TEXT NULL COMMENT 'ID Token',
    token_type VARCHAR(32) DEFAULT 'Bearer' COMMENT 'Token 类型',
    expires_in INT NULL COMMENT '过期时间(秒)',
    expires_at TIMESTAMP NULL COMMENT '过期时间点',
    account_id VARCHAR(128) NULL COMMENT 'ChatGPT 账户ID',
    user_id VARCHAR(128) NULL COMMENT '用户ID',
    plan_type VARCHAR(32) DEFAULT 'plus' COMMENT '订阅计划类型',
    raw_response JSON NULL COMMENT '完整 API 响应',
    session_id VARCHAR(64) NULL COMMENT '关联的会话ID',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_access_tokens_email (email),
    KEY idx_access_tokens_expires (expires_at),
    KEY idx_access_tokens_session (session_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 5. 错误快照表 (HTML 保存)
-- ============================================
CREATE TABLE IF NOT EXISTS error_snapshots (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    session_id VARCHAR(64) NOT NULL COMMENT '会话ID',
    email VARCHAR(255) NULL COMMENT '邮箱地址(可选)',
    step_name VARCHAR(64) NOT NULL COMMENT '出错时的步骤',
    error_code VARCHAR(64) NULL COMMENT '错误代码',
    error_message TEXT NULL COMMENT '错误信息',
    html_content MEDIUMTEXT NULL COMMENT '页面 HTML 内容',
    screenshot_path VARCHAR(512) NULL COMMENT '截图文件路径',
    url VARCHAR(1024) NULL COMMENT '当前页面 URL',
    page_title VARCHAR(512) NULL COMMENT '页面标题',
    cookies JSON NULL COMMENT '当前 Cookies',
    local_storage JSON NULL COMMENT 'LocalStorage',
    user_agent VARCHAR(512) NULL COMMENT 'User Agent',
    viewport VARCHAR(64) NULL COMMENT '视口大小',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_error_snapshots_session (session_id),
    KEY idx_error_snapshots_email (email),
    KEY idx_error_snapshots_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 6. 操作日志表 (通用)
-- ============================================
CREATE TABLE IF NOT EXISTS operation_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    log_level VARCHAR(16) NOT NULL DEFAULT 'info' COMMENT '日志级别: debug/info/warn/error',
    source VARCHAR(64) NOT NULL COMMENT '来源模块',
    operation VARCHAR(128) NOT NULL COMMENT '操作类型',
    message TEXT NULL COMMENT '日志消息',
    details JSON NULL COMMENT '详细信息',
    duration_ms INT NULL COMMENT '耗时毫秒',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_operation_logs_level (log_level),
    KEY idx_operation_logs_source (source),
    KEY idx_operation_logs_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 7. 代理资产表
-- ============================================
CREATE TABLE IF NOT EXISTS proxy_assets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    proxy_url VARCHAR(1024) NOT NULL COMMENT '代理 URL',
    proxy_type VARCHAR(16) NOT NULL DEFAULT 'http' COMMENT '代理类型: http/socks5/https',
    host VARCHAR(256) NULL COMMENT '主机',
    port INT NULL COMMENT '端口',
    username VARCHAR(128) NULL COMMENT '用户名',
    password VARCHAR(256) NULL COMMENT '密码',
    country VARCHAR(8) DEFAULT 'US' COMMENT '国家代码',
    status VARCHAR(16) NOT NULL DEFAULT 'active' COMMENT '状态: active/in_use/disabled',
    usage_count INT NOT NULL DEFAULT 0 COMMENT '使用次数',
    last_used_at TIMESTAMP NULL DEFAULT NULL COMMENT '最后使用时间',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_proxy_assets_status (status),
    KEY idx_proxy_assets_country (country)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 8. PayPal 手机号资产表
-- ============================================
CREATE TABLE IF NOT EXISTS paypal_phones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(32) NOT NULL COMMENT '手机号',
    phone_prefix VARCHAR(8) DEFAULT '+1' COMMENT '国际区号',
    api_key VARCHAR(255) NOT NULL DEFAULT '' COMMENT '接码 API key',
    api_url VARCHAR(512) NOT NULL DEFAULT '' COMMENT '接码 API URL',
    country VARCHAR(8) DEFAULT 'GB' COMMENT '国家代码',
    status VARCHAR(16) NOT NULL DEFAULT '可用' COMMENT '状态: 可用/禁用/过期',
    disabled_reason VARCHAR(255) NULL DEFAULT NULL COMMENT '禁用原因',
    usage_count INT NOT NULL DEFAULT 0 COMMENT '使用次数',
    success_count INT NOT NULL DEFAULT 0 COMMENT '成功次数',
    fail_count INT NOT NULL DEFAULT 0 COMMENT '失败次数',
    last_used_at TIMESTAMP NULL DEFAULT NULL COMMENT '最后使用时间',
    last_success_at TIMESTAMP NULL DEFAULT NULL COMMENT '最后成功时间',
    in_use TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否正在使用',
    locked_at TIMESTAMP NULL DEFAULT NULL COMMENT '锁定时间',
    locked_by VARCHAR(64) NULL DEFAULT NULL COMMENT '锁定者',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_paypal_phones_phone (phone),
    KEY idx_paypal_phones_pick (in_use, status, id),
    KEY idx_paypal_phones_country (country)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 9. OAuth 手机号资产表
-- ============================================
CREATE TABLE IF NOT EXISTS oauth_phones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(32) NOT NULL COMMENT '手机号',
    phone_prefix VARCHAR(8) DEFAULT '+1' COMMENT '国际区号',
    api_key VARCHAR(255) NOT NULL DEFAULT '' COMMENT '接码 API key',
    api_url VARCHAR(512) NOT NULL DEFAULT '' COMMENT '接码 API URL',
    country VARCHAR(8) DEFAULT 'GB' COMMENT '国家代码',
    status VARCHAR(16) NOT NULL DEFAULT '可用' COMMENT '状态: 可用/禁用/过期',
    disabled_reason VARCHAR(255) NULL DEFAULT NULL COMMENT '禁用原因',
    usage_count INT NOT NULL DEFAULT 0 COMMENT '使用次数',
    success_count INT NOT NULL DEFAULT 0 COMMENT '成功次数',
    fail_count INT NOT NULL DEFAULT 0 COMMENT '失败次数',
    last_used_at TIMESTAMP NULL DEFAULT NULL COMMENT '最后使用时间',
    last_success_at TIMESTAMP NULL DEFAULT NULL COMMENT '最后成功时间',
    in_use TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否正在使用',
    locked_at TIMESTAMP NULL DEFAULT NULL COMMENT '锁定时间',
    locked_by VARCHAR(64) NULL DEFAULT NULL COMMENT '锁定者',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_oauth_phones_phone (phone),
    KEY idx_oauth_phones_pick (in_use, status, id),
    KEY idx_oauth_phones_country (country)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================
-- 10. 手机验证码记录表
-- ============================================
CREATE TABLE IF NOT EXISTS sms_verification_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(32) NOT NULL COMMENT '手机号',
    phone_type VARCHAR(16) NOT NULL DEFAULT 'paypal' COMMENT '手机号类型: paypal/oauth',
    session_id VARCHAR(64) NULL COMMENT '关联的会话ID',
    request_id VARCHAR(128) NULL COMMENT 'API 请求ID',
    code VARCHAR(16) NULL COMMENT '收到的验证码',
    code_expired_at TIMESTAMP NULL COMMENT '验证码过期时间',
    status VARCHAR(16) NOT NULL DEFAULT 'pending' COMMENT '状态: pending/success/failed/expired',
    error_message TEXT NULL COMMENT '错误信息',
    duration_ms INT NULL COMMENT '耗时毫秒',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    KEY idx_sms_verification_phone (phone),
    KEY idx_sms_verification_session (session_id),
    KEY idx_sms_verification_type (phone_type),
    KEY idx_sms_verification_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

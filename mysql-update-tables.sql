-- 数据库更新脚本
-- 为现有表添加新的字段

-- ============================================
-- 1. 更新 pool_emails 表（如果需要）
-- ============================================
-- 检查并添加缺失的字段
-- ALTER TABLE pool_emails 
-- ADD COLUMN IF NOT EXISTS sort_order INT NOT NULL DEFAULT 0 AFTER locked_by,
-- ADD COLUMN IF NOT EXISTS is_active TINYINT(1) NOT NULL DEFAULT 1 AFTER sort_order;

-- ============================================
-- 2. 创建 paypal_phones 表
-- ============================================
CREATE TABLE IF NOT EXISTS paypal_phones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(32) NOT NULL COMMENT '手机号',
    phone_prefix VARCHAR(8) DEFAULT '+44' COMMENT '国际区号',
    api_key VARCHAR(255) NOT NULL DEFAULT '' COMMENT '接码 API key',
    api_url VARCHAR(512) NOT NULL DEFAULT '' COMMENT '接码 API URL',
    country VARCHAR(8) DEFAULT 'gb' COMMENT '国家代码',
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
-- 3. 创建 oauth_phones 表
-- ============================================
CREATE TABLE IF NOT EXISTS oauth_phones (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(32) NOT NULL COMMENT '手机号',
    phone_prefix VARCHAR(8) DEFAULT '+1' COMMENT '国际区号',
    api_key VARCHAR(255) NOT NULL DEFAULT '' COMMENT '接码 API key',
    api_url VARCHAR(512) NOT NULL DEFAULT '' COMMENT '接码 API URL',
    country VARCHAR(8) DEFAULT 'us' COMMENT '国家代码',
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
-- 4. 创建 sms_verification_logs 表
-- ============================================
CREATE TABLE IF NOT EXISTS sms_verification_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    phone VARCHAR(32) NOT NULL COMMENT '手机号/邮箱',
    phone_type VARCHAR(16) NOT NULL DEFAULT 'paypal' COMMENT '类型: paypal/oauth/email',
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

-- ============================================
-- 5. 为 pool_emails 添加缺失的字段（如果存在旧表）
-- ============================================
-- MySQL 8.0+ 可以使用 IF NOT EXISTS 语法
-- 以下是兼容写法

-- 添加 sort_order 字段
-- SET @exist := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS 
--                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pool_emails' AND COLUMN_NAME = 'sort_order');
-- SET @sqlstmt := IF(@exist = 0, 'ALTER TABLE pool_emails ADD COLUMN sort_order INT NOT NULL DEFAULT 0', 'SELECT 1');
-- PREPARE stmt FROM @sqlstmt;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;

-- 添加 is_active 字段
-- SET @exist := (SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS 
--                 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pool_emails' AND COLUMN_NAME = 'is_active');
-- SET @sqlstmt := IF(@exist = 0, 'ALTER TABLE pool_emails ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1', 'SELECT 1');
-- PREPARE stmt FROM @sqlstmt;
-- EXECUTE stmt;
-- DEALLOCATE PREPARE stmt;

/**
 * 数据库初始化脚本
 * 创建所需的表结构
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_paypal',
    password: process.env.DB_PASSWORD || 'Z5aX4e@9',
    database: process.env.DB_NAME || 'plus_papay'
};

async function createTables() {
    console.log('正在连接数据库...');
    console.log(`Host: ${DB_CONFIG.host}:${DB_CONFIG.port}`);
    console.log(`Database: ${DB_CONFIG.database}`);
    
    const connection = await mysql.createConnection(DB_CONFIG);
    
    try {
        // 创建 paypal_phones 表
        console.log('\n创建 paypal_phones 表...');
        await connection.execute(`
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ paypal_phones 表创建成功');
        
        // 创建 oauth_phones 表
        console.log('\n创建 oauth_phones 表...');
        await connection.execute(`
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ oauth_phones 表创建成功');
        
        // 创建 sms_verification_logs 表
        console.log('\n创建 sms_verification_logs 表...');
        await connection.execute(`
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
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ sms_verification_logs 表创建成功');
        
        console.log('\n========================================');
        console.log('✅ 所有表创建成功！');
        console.log('========================================');
        
    } finally {
        await connection.end();
    }
}

// 运行
if (require.main === module) {
    createTables()
        .then(() => {
            console.log('\n数据库初始化完成');
            process.exit(0);
        })
        .catch((error) => {
            console.error('\n❌ 数据库初始化失败:', error.message);
            process.exit(1);
        });
}

module.exports = { createTables };

/**
 * 创建必要的数据库表
 */

require('dotenv').config();
const mysql = require('mysql2/promise');

const DB_CONFIG = {
    host: process.env.DB_HOST || '103.73.161.157',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'plus_app',
    password: process.env.DB_PASSWORD || 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: process.env.DB_NAME || 'plus_papay'
};

async function createTables() {
    console.log('正在连接数据库...');
    const connection = await mysql.createConnection(DB_CONFIG);
    
    try {
        // 创建 access_tokens 表
        console.log('创建 access_tokens 表...');
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS access_tokens (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                session_id VARCHAR(255),
                access_token TEXT,
                refresh_token TEXT,
                token_type VARCHAR(50),
                expires_in INT,
                chatgpt_account_id VARCHAR(255),
                chatgpt_user_id VARCHAR(255),
                chatgpt_plan_type VARCHAR(50),
                sub VARCHAR(255),
                user_data JSON,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY idx_email (email),
                KEY idx_session (session_id),
                KEY idx_chatgpt_account (chatgpt_account_id)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ access_tokens 表创建成功');
        
        // 创建 login_sessions 表
        console.log('创建 login_sessions 表...');
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS login_sessions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                email VARCHAR(255) NOT NULL,
                session_id VARCHAR(255) NOT NULL,
                status ENUM('pending', 'in_progress', 'completed', 'failed') DEFAULT 'pending',
                error_message TEXT,
                error_code VARCHAR(100),
                started_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                completed_at TIMESTAMP NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY idx_session (session_id),
                KEY idx_email (email),
                KEY idx_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ login_sessions 表创建成功');
        
        // 创建 login_steps 表
        console.log('创建 login_steps 表...');
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS login_steps (
                id INT AUTO_INCREMENT PRIMARY KEY,
                session_id VARCHAR(255) NOT NULL,
                step_name VARCHAR(100) NOT NULL,
                step_order INT,
                status ENUM('pending', 'in_progress', 'completed', 'failed', 'skipped') DEFAULT 'pending',
                error_message TEXT,
                started_at TIMESTAMP NULL,
                completed_at TIMESTAMP NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                KEY idx_session (session_id),
                KEY idx_status (status)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ login_steps 表创建成功');
        
        // 创建 operations_log 表
        console.log('创建 operations_log 表...');
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS operations_log (
                id INT AUTO_INCREMENT PRIMARY KEY,
                level VARCHAR(20) NOT NULL,
                source VARCHAR(100) NOT NULL,
                operation VARCHAR(100) NOT NULL,
                message TEXT,
                details JSON,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                KEY idx_level (level),
                KEY idx_source (source),
                KEY idx_operation (operation),
                KEY idx_created_at (created_at)
            ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
        `);
        console.log('✅ operations_log 表创建成功');
        
        console.log('\n✅ 所有表创建完成!');
        
    } catch (error) {
        console.error('创建表失败:', error.message);
        throw error;
    } finally {
        await connection.end();
    }
}

createTables().catch(console.error);

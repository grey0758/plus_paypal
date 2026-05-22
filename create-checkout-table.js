const mysql = require('mysql2/promise');

async function createCheckoutTable() {
    const conn = await mysql.createConnection({
        host: '103.73.161.157',
        user: 'plus_app',
        password: 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: 'plus_papay'
    });
    
    console.log('创建 checkout_sessions 表...');
    
    await conn.execute(`
        CREATE TABLE IF NOT EXISTS checkout_sessions (
            id INT AUTO_INCREMENT PRIMARY KEY,
            email VARCHAR(255) NOT NULL,
            checkout_session_id VARCHAR(255) NOT NULL,
            paypal_url TEXT,
            ui_mode VARCHAR(50),
            processor_entity VARCHAR(100),
            payment_status VARCHAR(50),
            status ENUM('pending', 'completed', 'expired', 'failed') DEFAULT 'pending',
            expires_at DATETIME,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY idx_checkout_session (checkout_session_id),
            KEY idx_email (email),
            KEY idx_status (status)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    
    console.log('✅ checkout_sessions 表创建成功');
    
    await conn.end();
}

createCheckoutTable().catch(console.error);

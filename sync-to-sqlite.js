/**
 * 从远程 MySQL 同步数据到 SQLite
 */

require('dotenv').config();
const mysql = require('mysql2/promise');
const sqliteDb = require('./sqlite-db');

// 将 MySQL 值转换为 SQLite 可绑定的值
function convertValue(val) {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number') return val;
    if (typeof val === 'string') return val;
    if (val instanceof Date) return val.toISOString();
    return String(val);
}

async function syncData() {
    console.log('开始从远程 MySQL 同步数据到 SQLite...\n');
    
    const remoteConfig = {
        host: '103.73.161.157',
        port: 3306,
        user: 'plus_app',
        password: 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
        database: 'plus_papay'
    };
    
    let connection;
    try {
        connection = await mysql.createConnection(remoteConfig);
        console.log('✅ 连接到远程 MySQL 成功\n');
        
        // 1. 同步 checkout_sessions
        console.log('📋 同步 checkout_sessions...');
        const [sessions] = await connection.query('SELECT * FROM checkout_sessions');
        console.log(`   找到 ${sessions.length} 条记录`);
        
        sqliteDb.getDb().exec('DELETE FROM checkout_sessions');
        
        for (const row of sessions) {
            sqliteDb.getDb().prepare(`
                INSERT INTO checkout_sessions (id, email, paypal_url, status, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
            `).run(
                convertValue(row.id),
                convertValue(row.email),
                convertValue(row.paypal_url),
                convertValue(row.status),
                convertValue(row.created_at),
                convertValue(row.updated_at)
            );
        }
        console.log('   ✅ checkout_sessions 同步完成\n');
        
        // 2. 同步 paypal_phones
        console.log('📱 同步 paypal_phones...');
        const [phones] = await connection.query('SELECT * FROM paypal_phones');
        console.log(`   找到 ${phones.length} 条记录`);
        
        sqliteDb.getDb().exec('DELETE FROM paypal_phones');
        
        for (const row of phones) {
            sqliteDb.getDb().prepare(`
                INSERT INTO paypal_phones 
                (id, phone, phone_prefix, sms_api_key, api_url, country, usage_count, max_usage, sort_order, is_active, status, in_use, locked_at, locked_by, fail_count, last_used_at, last_success_at, success_count, disabled_reason, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                convertValue(row.id),
                convertValue(row.phone),
                convertValue(row.phone_prefix),
                convertValue(row.sms_api_key),
                convertValue(row.api_url),
                convertValue(row.country),
                convertValue(row.usage_count) || 0,
                convertValue(row.max_usage) || 5,
                convertValue(row.sort_order) || 0,
                convertValue(row.is_active) || 1,
                convertValue(row.status) || '正常',
                convertValue(row.in_use) || 0,
                convertValue(row.locked_at),
                convertValue(row.locked_by),
                convertValue(row.fail_count) || 0,
                convertValue(row.last_used_at),
                convertValue(row.last_success_at),
                convertValue(row.success_count) || 0,
                convertValue(row.disabled_reason),
                convertValue(row.created_at),
                convertValue(row.updated_at)
            );
        }
        console.log('   ✅ paypal_phones 同步完成\n');
        
        // 3. 同步 sms_verification_logs
        console.log('📝 同步 sms_verification_logs...');
        const [logs] = await connection.query('SELECT * FROM sms_verification_logs');
        console.log(`   找到 ${logs.length} 条记录`);
        
        sqliteDb.getDb().exec('DELETE FROM sms_verification_logs');
        
        for (const row of logs) {
            sqliteDb.getDb().prepare(`
                INSERT INTO sms_verification_logs 
                (id, phone, phone_type, session_id, request_id, code, code_expired_at, status, error_message, duration_ms, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
                convertValue(row.id),
                convertValue(row.phone),
                convertValue(row.phone_type),
                convertValue(row.session_id),
                convertValue(row.request_id),
                convertValue(row.code),
                convertValue(row.code_expired_at),
                convertValue(row.status),
                convertValue(row.error_message),
                convertValue(row.duration_ms) || 0,
                convertValue(row.created_at),
                convertValue(row.updated_at)
            );
        }
        console.log('   ✅ sms_verification_logs 同步完成\n');
        
        console.log('===========================================');
        console.log('✅ 数据同步完成！');
        console.log('===========================================');
        console.log('\n同步统计:');
        console.log(`  - checkout_sessions: ${sessions.length} 条`);
        console.log(`  - paypal_phones: ${phones.length} 条`);
        console.log(`  - sms_verification_logs: ${logs.length} 条`);
        
    } catch (e) {
        console.error('❌ 同步失败:', e.message);
    } finally {
        if (connection) await connection.end();
        sqliteDb.close();
        process.exit();
    }
}

syncData();

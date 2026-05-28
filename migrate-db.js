/**
 * 数据库迁移脚本
 * 将 access_tokens 和 checkout_sessions 的数据合并到 flow1_sessions，然后删除旧表
 *
 * 执行方式: node migrate-db.js
 */

require('dotenv').config();
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const paths = require('./src/core/paths');

const DB_PATH = path.join(paths.DATA_DIR, 'plus_paypal.db');

async function migrate() {
    console.log('[Migration] 开始数据库迁移...');
    console.log('[Migration] 数据库:', DB_PATH);

    // 备份数据库
    const backupPath = DB_PATH + '.backup-' + Date.now() + '.db';
    console.log(`[Migration] 备份数据库到: ${backupPath}`);
    fs.copyFileSync(DB_PATH, backupPath);

    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');

    try {
        // ========== 1. 添加 email_status 字段到 flow1_sessions ==========
        console.log('\n[Migration] 1. 检查并添加 email_status 字段...');
        const columns = db.prepare("PRAGMA table_info(flow1_sessions)").all();
        const hasEmailStatus = columns.some(c => c.name === 'email_status');
        if (!hasEmailStatus) {
            db.exec(`ALTER TABLE flow1_sessions ADD COLUMN email_status VARCHAR(32) DEFAULT 'unregistered'`);
            console.log('[Migration]   已添加 email_status 字段');
        } else {
            console.log('[Migration]   email_status 字段已存在，跳过');
        }

        // ========== 2. 添加 paypal_long_url 字段（PayPal 长链接） ==========
        const hasPaypalLongUrl = columns.some(c => c.name === 'paypal_long_url');
        if (!hasPaypalLongUrl) {
            db.exec(`ALTER TABLE flow1_sessions ADD COLUMN paypal_long_url TEXT`);
            console.log('[Migration]   已添加 paypal_long_url 字段');
        } else {
            console.log('[Migration]   paypal_long_url 字段已存在，跳过');
        }

        // ========== 3. 添加 cookies/localStorage 字段（如果不存在） ==========
        const hasCookies = columns.some(c => c.name === 'cookies');
        if (!hasCookies) {
            db.exec(`ALTER TABLE flow1_sessions ADD COLUMN cookies TEXT`);
            console.log('[Migration]   已添加 cookies 字段');
        }
        const hasLocalStorage = columns.some(c => c.name === 'local_storage');
        if (!hasLocalStorage) {
            db.exec(`ALTER TABLE flow1_sessions ADD COLUMN local_storage TEXT`);
            console.log('[Migration]   已添加 local_storage 字段');
        }
        const hasUserAgent = columns.some(c => c.name === 'user_agent');
        if (!hasUserAgent) {
            db.exec(`ALTER TABLE flow1_sessions ADD COLUMN user_agent VARCHAR(512)`);
            console.log('[Migration]   已添加 user_agent 字段');
        }
        const hasViewport = columns.some(c => c.name === 'viewport');
        if (!hasViewport) {
            db.exec(`ALTER TABLE flow1_sessions ADD COLUMN viewport VARCHAR(32)`);
            console.log('[Migration]   已添加 viewport 字段');
        }

        // ========== 4. 迁移 access_tokens 数据到 flow1_sessions ==========
        console.log('\n[Migration] 2. 迁移 access_tokens 数据...');
        const accessTokens = db.prepare('SELECT * FROM access_tokens').all();
        console.log(`[Migration]   找到 ${accessTokens.length} 条 access_tokens 记录`);

        let migratedAccess = 0;
        let skippedAccess = 0;
        const migrateAccessStmt = db.prepare(`
            UPDATE flow1_sessions SET
                access_token = COALESCE(NULLIF(access_token, ''), ?),
                refresh_token_response = COALESCE(NULLIF(refresh_token_response, ''), ?),
                id_token = COALESCE(NULLIF(id_token, ''), ?),
                session_token = COALESCE(NULLIF(session_token, ''), ?),
                expires_at = COALESCE(expires_at, ?),
                expires_in = COALESCE(expires_in, ?),
                chatgpt_account_id = COALESCE(NULLIF(chatgpt_account_id, ''), ?),
                chatgpt_plan_type = COALESCE(NULLIF(chatgpt_plan_type, ''), ?),
                user_data = COALESCE(user_data, ?),
                email_status = 'registered'
            WHERE email = ? AND (access_token IS NULL OR access_token = '')
        `);

        const insertAccessStmt = db.prepare(`
            INSERT INTO flow1_sessions (
                session_id, email, status, step, email_status,
                access_token, id_token, session_token, expires_at, expires_in,
                chatgpt_account_id, chatgpt_plan_type, user_data,
                created_at, updated_at
            ) VALUES (?, ?, 'completed', 'done', 'registered', ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `);

        const transactionAccess = db.transaction(() => {
            for (const row of accessTokens) {
                if (!row.access_token && !row.refresh_token) {
                    skippedAccess++;
                    continue;
                }

                // 尝试更新已有记录
                const updated = migrateAccessStmt.run(
                    row.access_token,
                    row.refresh_token,
                    row.id_token,
                    row.refresh_token,
                    row.expires_at,
                    row.expires_in,
                    row.chatgpt_account_id,
                    row.chatgpt_plan_type,
                    row.user_data,
                    row.email
                );

                if (updated.changes === 0) {
                    // 没有匹配的 flow1_session，插入新记录
                    try {
                        insertAccessStmt.run(
                            `migrated-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                            row.email,
                            row.access_token,
                            row.id_token,
                            row.refresh_token,
                            row.expires_at,
                            row.expires_in,
                            row.chatgpt_account_id,
                            row.chatgpt_plan_type,
                            row.user_data
                        );
                    } catch (e) {
                        // 可能是 email 重复，忽略
                    }
                }
                migratedAccess++;
            }
        });
        transactionAccess();
        console.log(`[Migration]   已迁移: ${migratedAccess} 条，跳过: ${skippedAccess} 条`);

        // ========== 5. 迁移 checkout_sessions 数据到 flow1_sessions ==========
        console.log('\n[Migration] 3. 迁移 checkout_sessions 数据...');
        const checkoutSessions = db.prepare('SELECT * FROM checkout_sessions').all();
        console.log(`[Migration]   找到 ${checkoutSessions.length} 条 checkout_sessions 记录`);

        let migratedCheckout = 0;
        const migrateCheckoutStmt = db.prepare(`
            UPDATE flow1_sessions SET
                checkout_session_id = COALESCE(NULLIF(checkout_session_id, ''), ?),
                checkout_url = COALESCE(NULLIF(checkout_url, ''), ?),
                checkout_ui_mode = COALESCE(NULLIF(checkout_ui_mode, ''), ?),
                checkout_processor = COALESCE(NULLIF(checkout_processor, ''), ?),
                checkout_status = COALESCE(NULLIF(checkout_status, 'pending'), ?),
                checkout_expires_at = COALESCE(checkout_expires_at, ?),
                paypal_long_url = COALESCE(NULLIF(paypal_long_url, ''), COALESCE(NULLIF(checkout_url, ''), ?))
            WHERE email = ?
        `);

        const transactionCheckout = db.transaction(() => {
            for (const row of checkoutSessions) {
                if (!row.checkout_session_id && !row.paypal_url) {
                    continue;
                }

                const updated = migrateCheckoutStmt.run(
                    row.checkout_session_id,
                    row.paypal_url,
                    row.ui_mode,
                    row.processor_entity,
                    row.payment_status,
                    row.expires_at,
                    row.paypal_url,
                    row.email
                );

                if (updated.changes > 0) {
                    migratedCheckout++;
                }
            }
        });
        transactionCheckout();
        console.log(`[Migration]   已迁移: ${migratedCheckout} 条`);

        // ========== 6. 删除旧表 ==========
        console.log('\n[Migration] 4. 删除旧表...');
        db.exec('DROP TABLE IF EXISTS access_tokens');
        console.log('[Migration]   已删除 access_tokens 表');
        db.exec('DROP TABLE IF EXISTS checkout_sessions');
        console.log('[Migration]   已删除 checkout_sessions 表');

        // ========== 7. 验证 ==========
        console.log('\n[Migration] 5. 验证结果...');
        const remainingAccess = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='access_tokens'").get();
        const remainingCheckout = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='checkout_sessions'").get();
        const flow1Count = db.prepare('SELECT COUNT(*) as count FROM flow1_sessions').get();
        const withTokens = db.prepare("SELECT COUNT(*) as count FROM flow1_sessions WHERE access_token IS NOT NULL AND access_token != ''").get();
        const withCheckout = db.prepare("SELECT COUNT(*) as count FROM flow1_sessions WHERE checkout_session_id IS NOT NULL AND checkout_session_id != ''").get();
        const registeredCount = db.prepare("SELECT COUNT(*) as count FROM flow1_sessions WHERE email_status = 'registered'").get();

        console.log(`[Migration]   access_tokens 表已删除: ${!remainingAccess}`);
        console.log(`[Migration]   checkout_sessions 表已删除: ${!remainingCheckout}`);
        console.log(`[Migration]   flow1_sessions 总记录: ${flow1Count.count}`);
        console.log(`[Migration]   有 token 的记录: ${withTokens.count}`);
        console.log(`[Migration]   有 checkout 的记录: ${withCheckout.count}`);
        console.log(`[Migration]   已注册的邮箱: ${registeredCount.count}`);

        console.log('\n[Migration] 完成!');
        console.log(`[Migration] 备份文件: ${backupPath}`);

    } finally {
        db.close();
    }
}

migrate().catch(e => {
    console.error('[Migration] 失败:', e.message);
    process.exit(1);
});

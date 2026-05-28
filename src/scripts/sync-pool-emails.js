/**
 * 同步 temp 文件中的邮箱账号到 pool_emails 数据库
 * 格式: email----password----clientId----refreshToken
 */
require('dotenv').config();
const fs = require('fs');
const db = require('./db');

function syncAccounts() {
    const lines = fs.readFileSync('temp', 'utf-8').trim().split('\n');
    console.log(`[Sync] 读取 temp 文件，共 ${lines.length} 行\n`);

    const entries = lines
        .map(l => l.split('----'))
        .filter(parts => parts.length >= 4);

    const upsertMany = db.getPool().transaction((rows) => {
        let ok = 0, skip = 0;
        for (const [email, password, clientId, refreshToken] of rows) {
            const result = db.upsertPoolEmail(email, password, clientId, refreshToken);
            if (result > 0) ok++; else skip++;
        }
        return { ok, skip };
    });

    const { ok, skip } = upsertMany(entries);
    console.log(`[Sync] 写入完成: 新增/更新 ${ok} 个, 跳过 ${skip} 个`);

    // 禁用 temp 文件中不再存在的邮箱
    const activeEmails = entries.map(e => e[0].trim().toLowerCase());
    if (activeEmails.length > 0) {
        const existing = db.getAllActiveEmails();
        const toDeactivate = existing
            .map(r => r.email)
            .filter(email => !activeEmails.includes(email.toLowerCase()));
        if (toDeactivate.length > 0) {
            db.deactivateEmails(toDeactivate);
            console.log(`[Sync] 禁用 ${toDeactivate.length} 个旧账号`);
        }
    }

    const stats = db.getPoolEmailStats();
    console.log(`\n[Sync] 数据库同步完成`);
    console.log(`  总计: ${stats.total} | 活跃: ${stats.active} | 已注册: ${stats.registered} | 可用: ${stats.available}`);
}

syncAccounts();

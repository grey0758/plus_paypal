/**
 * 清理 pool_emails，只保留 is_active=1 的邮箱
 */
const db = require('./db');

const pool = db.getPool();
const before = pool.prepare('SELECT COUNT(*) as c FROM pool_emails').get().c;

const r = pool.prepare('DELETE FROM pool_emails WHERE is_active = 0').run();

console.log(`清理前: ${before} 条`);
console.log(`删除:   ${r.changes} 条 (is_active=0 的旧记录)`);
console.log(`剩余:   ${before - r.changes} 条`);

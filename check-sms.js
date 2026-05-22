const db = require('./database-module');
const pool = db.getPool();

async function check() {
    try {
        const [rows] = await pool.query(
            "SELECT * FROM sms_verification_logs WHERE phone = '+19437775861' ORDER BY created_at DESC LIMIT 5"
        );
        console.log('短信验证记录:');
        console.log(JSON.stringify(rows, null, 2));
        
        // 也检查 paypal_phones 表
        const [phones] = await pool.query(
            "SELECT * FROM paypal_phones WHERE phone = '+19437775861'"
        );
        console.log('\n手机号记录:');
        console.log(JSON.stringify(phones, null, 2));
    } catch (e) {
        console.error('查询失败:', e.message);
    } finally {
        process.exit();
    }
}

check();

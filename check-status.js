/**
 * 检查 PayPal 手机号状态分布
 */
require('dotenv').config();
const db = require('./database-module');

async function checkStatus() {
    console.log('检查 PayPal 手机号状态分布...\n');
    
    const [r1] = await db.query('SELECT status, COUNT(*) as cnt FROM paypal_phones GROUP BY status');
    console.log('PayPal 手机号状态:');
    console.log(JSON.stringify(r1, null, 2));
    
    console.log('\n检查可用手机号:');
    const [r2] = await db.query("SELECT id, phone, status FROM paypal_phones WHERE status = '可用' LIMIT 5");
    console.log(JSON.stringify(r2, null, 2));
    
    console.log('\n检查正常状态手机号:');
    const [r3] = await db.query("SELECT id, phone, status FROM paypal_phones WHERE status = '正常' LIMIT 5");
    console.log(JSON.stringify(r3, null, 2));
    
    await db.close();
}

checkStatus().catch(console.error);

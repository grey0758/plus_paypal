const Database = require('better-sqlite3');
const path = require('path');
const dbPath = path.join(__dirname, 'data', 'plus_paypal.db');
const db = new Database(dbPath, { readonly: true });

const email = 'kanyealejandre87685@outlook.com';
const row = db.prepare('SELECT * FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC LIMIT 1').get(email);

if (!row) {
    console.log(`未找到 ${email}`);
} else {
    console.log('=== flow1_sessions ===');
    console.log('email:', row.email);
    console.log('status:', row.status, '| step:', row.step);
    console.log('plan:', row.chatgpt_plan_type);
    console.log('access_token:', (row.access_token || '').length, 'chars');
    console.log('expires_at:', row.expires_at);
    console.log('session_token:', (row.session_token || '').length, 'chars');
    console.log('chatgpt_account_id:', row.chatgpt_account_id);
    console.log('user_id:', row.user_id);
    console.log('user_name:', row.user_name);
    console.log('user_email:', row.user_email);
    console.log('checkout_session_id:', row.checkout_session_id);
    console.log('checkout_url:', row.checkout_url);
    console.log('cookies:', row.cookies ? `${row.cookies.length} chars` : 'NULL');
    console.log('local_storage:', row.local_storage ? `${row.local_storage.length} chars` : 'NULL');
    console.log('created_at:', row.created_at);
}

db.close();

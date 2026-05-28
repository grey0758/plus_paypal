const db = require('./src/core/db');

const email = 'dulcespica32153@outlook.com';
const sessions = db.query('SELECT session_id, status, step, chatgpt_plan_type, user_name, user_email, access_token, expires_at, checkout_session_id, created_at FROM flow1_sessions WHERE email = ? ORDER BY created_at DESC', [email]);

console.log(`=== ${email} 的所有 session (${sessions.length}) ===`);
sessions.forEach((s, i) => {
    console.log(`\n--- Session ${i + 1} ---`);
    console.log('session_id:', s.session_id);
    console.log('status:', s.status);
    console.log('step:', s.step);
    console.log('plan:', s.chatgpt_plan_type);
    console.log('user_name:', s.user_name);
    console.log('user_email:', s.user_email);
    console.log('access_token 长度:', (s.access_token || '').length);
    console.log('expires_at:', s.expires_at);
    console.log('checkout_session_id:', s.checkout_session_id);
    console.log('created_at:', s.created_at);
});

db.close();

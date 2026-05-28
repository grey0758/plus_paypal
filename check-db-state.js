const db = require('./src/core/db');

console.log('=== Emails ===');
const emails = db.query('SELECT email, registered, is_active, in_use FROM pool_emails LIMIT 10');
console.log(JSON.stringify(emails, null, 2));

console.log('\n=== Flow1 Stats ===');
const stats = db.getFlow1Stats();
console.log(JSON.stringify(stats, null, 2));

console.log('\n=== Incomplete Sessions ===');
const sessions = db.getIncompleteFlow1Sessions();
console.log(`Count: ${sessions.length}`);
if (sessions.length > 0) {
    sessions.slice(0, 5).forEach(s => {
        console.log(`  ${s.email} | ${s.status} | step=${s.step} | id=${s.session_id}`);
    });
}

console.log('\n=== Recent Sessions ===');
const recent = db.query('SELECT session_id, email, status, step, created_at FROM flow1_sessions ORDER BY created_at DESC LIMIT 5');
recent.forEach(s => console.log(JSON.stringify(s)));

db.close();

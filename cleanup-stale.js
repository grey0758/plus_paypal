const db = require('./src/core/db');

console.log('=== Cleaning stale in_progress sessions ===');
const stale = db.query("SELECT session_id, email, status, step, created_at FROM flow1_sessions WHERE status = 'in_progress'");
console.log(`Found ${stale.length} stale sessions:`);
stale.forEach(s => console.log(`  ${s.session_id} | ${s.email} | step=${s.step}`));

for (const s of stale) {
    // Reset the email's in_use lock if any
    db.execute("UPDATE pool_emails SET in_use = 0 WHERE email = ?", [s.email]);
    // Delete step logs
    db.execute("DELETE FROM flow1_step_logs WHERE session_id = ?", [s.session_id]);
    // Delete session
    db.execute("DELETE FROM flow1_sessions WHERE session_id = ?", [s.session_id]);
    console.log(`  Cleaned: ${s.session_id} (${s.email})`);
}

console.log(`\nDone. ${stale.length} sessions cleaned.`);

// Pick first available email for testing
const emails = db.query("SELECT email FROM pool_emails WHERE is_active = 1 AND registered = 0 LIMIT 1");
if (emails.length > 0) {
    console.log(`\nNext test email: ${emails[0].email}`);
} else {
    console.log('\nNo available emails found.');
}

db.close();

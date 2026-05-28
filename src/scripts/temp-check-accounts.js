const db = require('./db');

console.log('=== Checking uniquefarrellblt@gmail.com ===');
const session = db.getFlow1SessionByEmail('uniquefarrellblt@gmail.com');
if (session) {
  console.log('Found session:');
  console.log('  email:', session.email);
  console.log('  status:', session.status);
  console.log('  checkout_url:', session.checkout_url ? session.checkout_url.substring(0,80)+'...' : 'N/A');
  console.log('  checkout_session_id:', session.checkout_session_id);
  console.log('  chatgpt_plan_type:', session.chatgpt_plan_type);
  console.log('  session_id:', session.session_id);
} else {
  console.log('No session found for uniquefarrellblt@gmail.com');
  console.log('\nChecking recent flow1 sessions...');
  const all = db.query('SELECT session_id, email, status, checkout_url, checkout_session_id, chatgpt_plan_type FROM flow1_sessions ORDER BY created_at DESC LIMIT 10');
  all.forEach(s => {
    console.log(`  ${s.email} | ${s.status} | ${s.checkout_session_id || 'no-checkout'} | ${s.checkout_url ? 'has-url' : 'no-url'}`);
  });
}

console.log('\n=== Checking available phones ===');
const phone = db.getAvailablePayPalPhone();
console.log('Available phone:', phone ? phone.phone : 'NONE');

console.log('\n=== Checking browser whitelist ===');
const fs = require('fs');
try {
  const raw = fs.readFileSync('./browser-whitelist.json', 'utf-8');
  const cleaned = raw.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const cfg = JSON.parse(cleaned);
  console.log('Allowed patterns:', cfg.allowedPatterns || []);
} catch (e) {
  console.log('Whitelist error:', e.message);
}

db.close();

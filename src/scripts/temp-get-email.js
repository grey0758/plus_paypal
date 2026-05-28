const db = require('./db');
const r = db.query(`
  SELECT email FROM pool_emails
  WHERE is_active = 1
    AND email NOT LIKE '%@%@%'
    AND email LIKE '%@%.%'
  ORDER BY RANDOM() LIMIT 1
`)[0];
console.log(r && r.email);
db.close();

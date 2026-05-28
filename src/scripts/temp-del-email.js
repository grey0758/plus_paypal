const db = require('./db');
db.execute('DELETE FROM pool_emails WHERE email = ?', ['marjolainekundequ@outlook.com']);
console.log('已删除');
db.close();

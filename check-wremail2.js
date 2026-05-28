require('dotenv').config();
const wremail = require('./src/services/wremail');

async function checkWremail() {
    console.log('CLIENT_ID:', process.env.POOL_EMAIL_CLIENT_ID ? process.env.POOL_EMAIL_CLIENT_ID.slice(0, 10) + '...' : 'NOT SET');
    console.log('REFRESH_TOKEN:', process.env.POOL_EMAIL_REFRESH_TOKEN ? process.env.POOL_EMAIL_REFRESH_TOKEN.slice(0, 10) + '...' : 'NOT SET');

    console.log('\nChecking wremail service...');
    try {
        const health = await wremail.healthCheck();
        console.log('Health:', JSON.stringify(health, null, 2));
    } catch (e) {
        console.log(`Health check failed: ${e.message}`);
    }
}

checkWremail().finally(() => process.exit(0));

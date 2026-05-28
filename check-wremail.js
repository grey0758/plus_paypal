const wremail = require('./src/services/wremail');

async function checkWremail() {
    console.log('Checking wremail service...');
    try {
        const health = await wremail.healthCheck();
        console.log('Health:', JSON.stringify(health, null, 2));
    } catch (e) {
        console.log(`Health check failed: ${e.message}`);
    }

    console.log('\nChecking email alleanarison6187@outlook.com for any pending codes...');
    const clientId = process.env.POOL_EMAIL_CLIENT_ID;
    const refreshToken = process.env.POOL_EMAIL_REFRESH_TOKEN;
    if (!clientId || !refreshToken) {
        console.log('Missing wremail credentials in .env');
        return;
    }

    try {
        const result = await wremail.getCode('alleanarison6187@outlook.com', clientId, refreshToken, (round) => {
            if (round % 5 === 0) console.log(`Polling round ${round}...`);
        });
        console.log('Result:', result);
    } catch (e) {
        console.log(`getCode error: ${e.message}`);
    }
}

checkWremail();

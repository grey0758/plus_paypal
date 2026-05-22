require('dotenv').config();
const smsCode = require('./sms-code');

async function getCode() {
    console.log('正在获取验证码...');
    
    try {
        const result = await smsCode.fetchCodeWithPhone({
            phone: '+19437775861',
            apiKey: '',
            apiUrl: 'http://a.62-us.com/api/get_sms?key=baf16d9208262fa8717b24e72ecddb41',
            type: 'paypal',
            sessionId: `check-${Date.now()}`,
            maxRetries: 30,
            interval: 5000
        });
        
        console.log('\n========== 验证码结果 ==========');
        console.log(`手机号: ${result.phone}`);
        console.log(`验证码: ${result.code}`);
        console.log(`耗时: ${Math.round(result.duration / 1000)}秒`);
        console.log('================================');
    } catch (e) {
        console.error('获取失败:', e.message);
    }
    
    process.exit();
}

getCode();

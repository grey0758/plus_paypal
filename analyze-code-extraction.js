/**
 * 验证码提取逻辑分析
 */

console.log('='.repeat(70));
console.log('验证码提取逻辑分析');
console.log('='.repeat(70));
console.log();

// 当前验证码提取逻辑
function extractCode(responseData) {
    const text = typeof responseData === 'string' ? responseData : JSON.stringify(responseData);
    
    console.log('【原始响应】');
    console.log(text.substring(0, 300));
    console.log();
    
    // 1. 检查 STATUS_OK 格式
    const statusOkMatch = text.match(/STATUS_OK[:：](\d{4,6})/);
    if (statusOkMatch) {
        console.log(`[匹配] STATUS_OK格式: ${statusOkMatch[1]}`);
        return statusOkMatch[1];
    }
    
    // 2. 检查 JSON 格式
    try {
        const json = JSON.parse(text);
        if (json.code && typeof json.code === 'string') {
            console.log(`[匹配] JSON.code: ${json.code}`);
            return json.code;
        }
        if (json.verificationCode) {
            console.log(`[匹配] JSON.verificationCode: ${json.verificationCode}`);
            return json.verificationCode;
        }
        if (json.sms) {
            const match = String(json.sms).match(/\d+/)?.[0];
            console.log(`[匹配] JSON.sms数字: ${match}`);
            return match;
        }
    } catch {}
    
    // 3. 直接提取数字（5位以上优先）
    const patterns = [
        /(?<![0-9])(\d{6})(?![0-9])/,  // 6位数字
        /(?<![0-9])(\d{5})(?![0-9])/,  // 5位数字
        /(?<![0-9])(\d{4})(?![0-9])/,  // 4位数字
    ];
    
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match) {
            const num = match[1];
            // 排除年份
            if (/^20\d{2}$/.test(num)) continue;
            console.log(`[匹配] 直接提取${match[0].length}位数字: ${num}`);
            return num;
        }
    }
    
    console.log('[未匹配] 未找到验证码');
    return null;
}

// 测试用例
console.log('【测试用例分析】');
console.log('-'.repeat(50));

const testCases = [
    // 62-US 格式
    'STATUS_OK:123456',
    'STATUS_OK:6543',
    'no|暂无验证码|到期时间：2026-07-29 00:00:00',
    
    // YueCheng 格式
    'no丨暂时没有收到消息',
    '{"code": 200, "msg": "ok", "data": {"sms": "888888"}}',
    '{"code": 200, "msg": "ok", "data": {"sms": "1234"}}',
    
    // 其他格式
    '您的验证码是：135790，请勿泄露',
    'Code: 987654321',
    '123456',
    '有效期至 2026-12-31，验证码 5432',
];

for (const tc of testCases) {
    console.log(`\n输入: "${tc}"`);
    const result = extractCode(tc);
    console.log(`结果: ${result || '(无)'}`);
}

console.log();
console.log('='.repeat(70));
console.log('两个模块对比');
console.log('='.repeat(70));
console.log();
console.log('【paypal_phones】');
console.log('-'.repeat(50));
console.log('用途: PayPal 验证');
console.log('API: 62-us.com / 699.chat');
console.log('响应格式: STATUS_OK:xxxxxx 或 no|暂无验证码');
console.log('验证码长度: 通常 4-6 位');
console.log();
console.log('【auth_phone_assets】');
console.log('-'.repeat(50));
console.log('用途: 通用手机验证');
console.log('API: mail-api.yuecheng.shop');
console.log('响应格式: JSON {code, msg, data.sms}');
console.log('验证码长度: 通常 4-6 位');
console.log();
console.log('='.repeat(70));

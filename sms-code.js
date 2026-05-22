/**
 * 手机号验证码获取模块
 * 支持 PayPal 和 OAuth 两种服务类型
 * 
 * 功能:
 * - 从本地数据库获取可用手机号
 * - 调用接码 API 获取验证码
 * - 轮询获取验证码
 * - 保存验证码到数据库
 * - 统计成功/失败次数
 * 
 * 使用方式:
 * 
 * // 获取 PayPal 手机验证码（从数据库获取手机号）
 * const smsCode = require('./sms-code');
 * const result = await smsCode.fetchPayPalCode({ country: 'gb' });
 * 
 * // 获取 OAuth 手机验证码（从数据库获取手机号）
 * const result = await smsCode.fetchOAuthCode({ country: 'us' });
 * 
 * // 直接指定手机号获取验证码
 * const result = await smsCode.fetchCodeWithPhone({
 *     phone: '+447911123456',
 *     apiKey: 'xxx',
 *     apiUrl: 'xxx',
 *     type: 'paypal'
 * });
 */

const axios = require('axios');
const db = require('./sqlite-db');

// 服务类型常量
const PHONE_TYPES = {
    PAYPAL: 'paypal',
    OAUTH: 'oauth'
};

// 配置
const CONFIG = {
    // 默认 API 配置
    defaultApiUrl: process.env.SMS_API_BASE_URL || 'https://api.sms-activate.org/stubs/handler_api.php',
    
    // 默认轮询配置
    defaultMaxRetries: 30,
    defaultInterval: 5000
};

/**
 * 从 URL 中提取 key（如果存在）
 */
function extractKeyFromUrl(url) {
    try {
        const urlObj = new URL(url);
        return urlObj.searchParams.get('key') || '';
    } catch {
        return '';
    }
}

/**
 * 通用 SMS API 请求
 * 支持两种模式：
 * 1. 独立的 api_key 参数
 * 2. 嵌入在 api_url 中的 key 参数
 */
async function smsApiRequest(apiUrl, apiKey, action, params = {}) {
    let finalUrl;
    let finalApiKey = apiKey;
    
    // 如果 api_key 为空，但 URL 中包含 key，则使用 URL 中的 key
    if (!finalApiKey && apiUrl) {
        finalApiKey = extractKeyFromUrl(apiUrl);
    }
    
    // 如果 URL 中已经包含 key 参数，则不重复添加
    const urlHasKey = apiUrl && (
        apiUrl.includes('?key=') || 
        apiUrl.includes('&key=') ||
        apiUrl.includes('?api_key=') ||
        apiUrl.includes('&api_key=')
    );
    
    if (urlHasKey) {
        // URL 中已包含 key，直接使用 URL + 其他参数
        finalUrl = new URL(apiUrl);
        // 移除原有的 api_key（如果有）
        finalUrl.searchParams.delete('api_key');
        // 添加其他参数
        finalUrl.searchParams.set('action', action);
        for (const [key, value] of Object.entries(params)) {
            if (key !== 'api_key') {
                finalUrl.searchParams.set(key, value);
            }
        }
    } else {
        // URL 中没有 key，使用参数传递
        finalUrl = new URL(apiUrl);
        finalUrl.searchParams.set('api_key', finalApiKey);
        finalUrl.searchParams.set('action', action);
        for (const [key, value] of Object.entries(params)) {
            finalUrl.searchParams.set(key, value);
        }
    }
    
    const response = await axios.get(finalUrl.toString(), {
        timeout: 30000
    });
    
    return response.data;
}

/**
 * 从响应中提取验证码
 * 支持格式:
 * - STATUS_OK:123456
 * - yes|PayPal: 852242 is your security code...
 * - {"code": 200, "data": {"sms": "123456"}}
 */
function extractCodeFromResponse(response) {
    const text = typeof response === 'string' ? response : JSON.stringify(response);
    
    // 格式: STATUS_OK:123456
    if (text.includes('STATUS_OK:')) {
        const match = text.match(/STATUS_OK[:：](\d+)/);
        if (match) return match[1];
    }
    
    // 格式: yes|PayPal: 852242 is your security code...
    if (text.includes('yes|')) {
        const match = text.match(/yes\|[^:：]*[:：]\s*(\d{4,8})/);
        if (match) return match[1];
        
        // 备用: 直接提取数字
        const numMatch = text.match(/yes\|.*?(\d{4,8})/);
        if (numMatch) return numMatch[1];
    }
    
    // JSON 格式
    try {
        const json = typeof response === 'string' ? JSON.parse(response) : response;
        if (json.data?.sms) return String(json.data.sms);
        if (json.sms) return String(json.sms);
        if (json.code && typeof json.code === 'string') return json.code;
        if (json.verificationCode) return json.verificationCode;
    } catch {}
    
    return null;
}

/**
 * 获取验证码（轮询）
 */
async function getCodeFromApi(apiUrl, apiKey, requestId, maxRetries = 30, interval = 5000) {
    console.log(`[SMS] 开始轮询验证码: requestId=${requestId}`);
    
    let pollRound = 0;
    
    while (pollRound < maxRetries) {
        pollRound++;
        
        try {
            const response = await smsApiRequest(apiUrl, apiKey, 'getStatus', {
                id: requestId
            });
            
            // 使用通用提取函数
            const code = extractCodeFromResponse(response);
            
            if (code) {
                console.log(`[SMS] ✅ 获取到验证码: ${code}`);
                return code;
            }
            
            // 处理状态消息
            if (typeof response === 'string') {
                if (response === 'STATUS_WAIT_CODE') {
                    if (pollRound === 1 || pollRound % 5 === 0) {
                        console.log(`[SMS] 等待验证码... ${pollRound}/${maxRetries}`);
                    }
                } else if (response === 'STATUS_WAIT_RESEND') {
                    console.log(`[SMS] 等待验证码重发...`);
                } else if (response === 'STATUS_CANCEL') {
                    throw new Error('验证码请求已被取消');
                } else if (response.startsWith('no|')) {
                    if (pollRound === 1 || pollRound % 5 === 0) {
                        console.log(`[SMS] 暂无验证码... ${pollRound}/${maxRetries}`);
                    }
                } else if (response.startsWith('yes|')) {
                    // 这种情况理论上在上面已经处理了
                    console.log(`[SMS] 检测到验证码响应: ${response.substring(0, 50)}...`);
                }
            } else {
                // JSON 响应
                if (response.status === 'WAIT' || response.status === 'PENDING') {
                    if (pollRound === 1 || pollRound % 5 === 0) {
                        console.log(`[SMS] 等待验证码... ${pollRound}/${maxRetries}`);
                    }
                }
            }
            
        } catch (error) {
            console.warn(`[SMS] 轮询异常: ${error.message}`);
        }
        
        await new Promise(r => setTimeout(r, interval));
    }
    
    throw new Error(`验证码获取超时（${maxRetries}轮内未收到）`);
}

/**
 * 获取 PayPal 手机验证码
 * 从本地数据库获取手机号，然后调用 API 获取验证码
 * 
 * @param {Object} options - 配置选项
 * @param {string} options.country - 国家代码（可选）
 * @param {string} options.sessionId - 会话ID
 * @param {number} options.maxRetries - 最大重试次数
 * @param {number} options.interval - 轮询间隔
 * @returns {Promise<{success: boolean, phone: string, code: string, duration: number}>}
 */
async function fetchPayPalCode(options = {}) {
    const {
        country = null,
        sessionId = `paypal-${Date.now()}`,
        maxRetries = CONFIG.defaultMaxRetries,
        interval = CONFIG.defaultInterval
    } = options;
    
    const startTime = Date.now();
    
    console.log('='.repeat(50));
    console.log(`[PayPal SMS] 获取手机验证码`);
    console.log(`[PayPal SMS] 国家: ${country || '任意'}, 会话ID: ${sessionId}`);
    console.log('='.repeat(50));
    
    let verificationId = null;
    let phone = null;
    let phoneRecord = null;
    
    try {
        // 1. 从数据库获取可用手机号
        console.log('[PayPal SMS] 步骤1: 从数据库获取手机号...');
        phoneRecord = await db.getAvailablePayPalPhoneAsync(country);
        
        if (!phoneRecord) {
            throw new Error('没有可用的 PayPal 手机号，请先导入手机号到数据库');
        }
        
        phone = phoneRecord.phone;
        const { api_key, api_url } = phoneRecord;
        
        console.log(`[PayPal SMS] 获取到手机号: ${phone}`);
        console.log(`[PayPal SMS] API Key: ${api_key.substring(0, 10)}...`);
        
        // 2. 锁定手机号
        await db.lockPayPalPhoneAsync(phone, sessionId);
        
        // 3. 创建验证码记录
        verificationId = await db.saveSmsVerificationAsync({
            phone,
            phone_type: PHONE_TYPES.PAYPAL,
            session_id: sessionId,
            status: 'pending'
        });
        
        // 4. 调用 API 获取验证码
        console.log('[PayPal SMS] 步骤2: 调用 API 获取验证码...');
        
        // 模拟获取验证码（实际需要根据具体 API 调整）
        const code = await getCodeFromApi(api_url, api_key, phone, maxRetries, interval);
        
        const duration = Date.now() - startTime;
        
        // 5. 更新记录
        await db.updateSmsVerificationAsync(verificationId, {
            code,
            status: 'success',
            duration_ms: duration
        });
        
        // 6. 标记手机号成功
        await db.markPayPalPhoneSuccess(phone);
        
        console.log('='.repeat(50));
        console.log(`[PayPal SMS] ✅ 成功`);
        console.log(`[PayPal SMS] 手机号: ${phone}`);
        console.log(`[PayPal SMS] 验证码: ${code}`);
        console.log(`[PayPal SMS] 耗时: ${Math.round(duration / 1000)}s`);
        console.log('='.repeat(50));
        
        return {
            success: true,
            type: PHONE_TYPES.PAYPAL,
            phone,
            code,
            duration,
            verificationId
        };
        
    } catch (error) {
        const duration = Date.now() - startTime;
        
        // 更新失败记录
        if (verificationId) {
            await db.updateSmsVerificationAsync(verificationId, {
                status: 'failed',
                error_message: error.message,
                duration_ms: duration
            });
        }
        
        // 释放手机号
        if (phone) {
            await db.releasePayPalPhoneAsync(phone);
            await db.markPayPalPhoneFailedAsync(phone, error.message);
        }
        
        console.error('='.repeat(50));
        console.error(`[PayPal SMS] ❌ 失败: ${error.message}`);
        console.error(`[PayPal SMS] 耗时: ${Math.round(duration / 1000)}s`);
        console.error('='.repeat(50));
        
        return {
            success: false,
            type: PHONE_TYPES.PAYPAL,
            phone,
            error: error.message,
            duration,
            verificationId
        };
    }
}

/**
 * 获取 OAuth 手机验证码
 * 从本地数据库获取手机号，然后调用 API 获取验证码
 * 
 * @param {Object} options - 配置选项
 * @param {string} options.country - 国家代码（可选）
 * @param {string} options.sessionId - 会话ID
 * @param {number} options.maxRetries - 最大重试次数
 * @param {number} options.interval - 轮询间隔
 * @returns {Promise<{success: boolean, phone: string, code: string, duration: number}>}
 */
async function fetchOAuthCode(options = {}) {
    const {
        country = null,
        sessionId = `oauth-${Date.now()}`,
        maxRetries = CONFIG.defaultMaxRetries,
        interval = CONFIG.defaultInterval
    } = options;
    
    const startTime = Date.now();
    
    console.log('='.repeat(50));
    console.log(`[OAuth SMS] 获取手机验证码`);
    console.log(`[OAuth SMS] 国家: ${country || '任意'}, 会话ID: ${sessionId}`);
    console.log('='.repeat(50));
    
    let verificationId = null;
    let phone = null;
    let phoneRecord = null;
    
    try {
        // 1. 从数据库获取可用手机号
        console.log('[OAuth SMS] 步骤1: 从数据库获取手机号...');
        phoneRecord = await db.getAvailableOAuthPhoneAsync(country);
        
        if (!phoneRecord) {
            throw new Error('没有可用的 OAuth 手机号，请先导入手机号到数据库');
        }
        
        phone = phoneRecord.phone;
        const { api_key, api_url } = phoneRecord;
        
        console.log(`[OAuth SMS] 获取到手机号: ${phone}`);
        console.log(`[OAuth SMS] API Key: ${api_key.substring(0, 10)}...`);
        
        // 2. 锁定手机号
        await db.lockOAuthPhoneAsync(phone, sessionId);
        
        // 3. 创建验证码记录
        verificationId = await db.saveSmsVerificationAsync({
            phone,
            phone_type: PHONE_TYPES.OAUTH,
            session_id: sessionId,
            status: 'pending'
        });
        
        // 4. 调用 API 获取验证码
        console.log('[OAuth SMS] 步骤2: 调用 API 获取验证码...');
        
        const code = await getCodeFromApi(api_url, api_key, phone, maxRetries, interval);
        
        const duration = Date.now() - startTime;
        
        // 5. 更新记录
        await db.updateSmsVerificationAsync(verificationId, {
            code,
            status: 'success',
            duration_ms: duration
        });
        
        // 6. 标记手机号成功
        await db.markOAuthPhoneSuccessAsync(phone);
        
        console.log('='.repeat(50));
        console.log(`[OAuth SMS] ✅ 成功`);
        console.log(`[OAuth SMS] 手机号: ${phone}`);
        console.log(`[OAuth SMS] 验证码: ${code}`);
        console.log(`[OAuth SMS] 耗时: ${Math.round(duration / 1000)}s`);
        console.log('='.repeat(50));
        
        return {
            success: true,
            type: PHONE_TYPES.OAUTH,
            phone,
            code,
            duration,
            verificationId
        };
        
    } catch (error) {
        const duration = Date.now() - startTime;
        
        // 更新失败记录
        if (verificationId) {
            await db.updateSmsVerificationAsync(verificationId, {
                status: 'failed',
                error_message: error.message,
                duration_ms: duration
            });
        }
        
        // 释放手机号
        if (phone) {
            await db.releaseOAuthPhoneAsync(phone);
            await db.markOAuthPhoneFailedAsync(phone, error.message);
        }
        
        console.error('='.repeat(50));
        console.error(`[OAuth SMS] ❌ 失败: ${error.message}`);
        console.error(`[OAuth SMS] 耗时: ${Math.round(duration / 1000)}s`);
        console.error('='.repeat(50));
        
        return {
            success: false,
            type: PHONE_TYPES.OAUTH,
            phone,
            error: error.message,
            duration,
            verificationId
        };
    }
}

/**
 * 使用指定手机号获取验证码
 * 
 * @param {Object} options - 配置选项
 * @param {string} options.phone - 手机号
 * @param {string} options.apiKey - API Key
 * @param {string} options.apiUrl - API URL
 * @param {string} options.type - 手机号类型: 'paypal' / 'oauth'
 * @param {string} options.sessionId - 会话ID
 * @returns {Promise<{success: boolean, phone: string, code: string, duration: number}>}
 */
async function fetchCodeWithPhone(options = {}) {
    const {
        phone,
        apiKey,
        apiUrl = CONFIG.defaultApiUrl,
        type = PHONE_TYPES.PAYPAL,
        sessionId = `phone-${Date.now()}`,
        maxRetries = CONFIG.defaultMaxRetries,
        interval = CONFIG.defaultInterval
    } = options;
    
    const startTime = Date.now();
    
    console.log('='.repeat(50));
    console.log(`[Phone SMS] 使用指定手机号获取验证码`);
    console.log(`[Phone SMS] 手机号: ${phone}`);
    console.log(`[Phone SMS] 类型: ${type}`);
    console.log('='.repeat(50));
    
    let verificationId = null;
    
    try {
        // 1. 创建验证码记录
        verificationId = await db.saveSmsVerificationAsync({
            phone,
            phone_type: type,
            session_id: sessionId,
            status: 'pending'
        });
        
        // 2. 调用 API 获取验证码
        const code = await getCodeFromApi(apiUrl, apiKey, phone, maxRetries, interval);
        
        const duration = Date.now() - startTime;
        
        // 3. 更新记录
        await db.updateSmsVerificationAsync(verificationId, {
            code,
            status: 'success',
            duration_ms: duration
        });
        
        console.log('='.repeat(50));
        console.log(`[Phone SMS] ✅ 成功`);
        console.log(`[Phone SMS] 手机号: ${phone}`);
        console.log(`[Phone SMS] 验证码: ${code}`);
        console.log(`[Phone SMS] 耗时: ${Math.round(duration / 1000)}s`);
        console.log('='.repeat(50));
        
        return {
            success: true,
            type,
            phone,
            code,
            duration,
            verificationId
        };
        
    } catch (error) {
        const duration = Date.now() - startTime;
        
        if (verificationId) {
            await db.updateSmsVerificationAsync(verificationId, {
                status: 'failed',
                error_message: error.message,
                duration_ms: duration
            });
        }
        
        console.error('='.repeat(50));
        console.error(`[Phone SMS] ❌ 失败: ${error.message}`);
        console.error(`[Phone SMS] 耗时: ${Math.round(duration / 1000)}s`);
        console.error('='.repeat(50));
        
        return {
            success: false,
            type,
            phone,
            error: error.message,
            duration,
            verificationId
        };
    }
}

/**
 * 验证 API 可用性
 */
async function verifyApi(apiUrl, apiKey) {
    console.log(`[SMS] 验证 API 连接...`);
    
    try {
        const response = await smsApiRequest(apiUrl, apiKey, 'getBalance');
        
        if (typeof response === 'string' && response.startsWith('BALANCE:')) {
            const amount = response.split(':')[1];
            console.log(`[SMS] ✅ API 验证成功，余额: ${amount}`);
            return { success: true, balance: amount };
        }
        
        if (typeof response === 'object' && response.balance) {
            console.log(`[SMS] ✅ API 验证成功，余额: ${response.balance}`);
            return { success: true, balance: response.balance };
        }
        
        return { success: false, error: '获取余额失败' };
        
    } catch (error) {
        console.error(`[SMS] ❌ API 验证失败: ${error.message}`);
        return { success: false, error: error.message };
    }
}

/**
 * 获取 PayPal 手机号统计
 */
async function getPayPalStats() {
    return await db.getPayPalPhoneStats();
}

/**
 * 获取 OAuth 手机号统计
 */
async function getOAuthStats() {
    return await db.getOAuthPhoneStats();
}

/**
 * 获取验证码记录
 */
async function getVerificationRecord(phone, phoneType = null) {
    return await db.getSmsVerification(phone, phoneType);
}

module.exports = {
    PHONE_TYPES,
    CONFIG,
    
    // 获取验证码
    fetchPayPalCode,
    fetchOAuthCode,
    fetchCodeWithPhone,
    
    // 工具方法
    verifyApi,
    getPayPalStats,
    getOAuthStats,
    getVerificationRecord
};

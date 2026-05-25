/**
 * 邮箱验证码获取模块
 * 
 * 功能:
 * - 通过 wyx66 API 获取邮箱验证码
 * - 自动保存验证码记录到数据库
 * - 关联邮箱和手机号记录
 * 
 * 使用方式:
 * 
 * // 获取邮箱验证码
 * const result = await EmailCode.fetch(email, credentials, options);
 */

// 复用 wremail 模块
const wremailModule = require('./wremail-module');
const db = require('./database-module');

// 服务类型常量
const SERVICE_TYPE = 'email';

/**
 * 获取邮箱验证码
 * 
 * @param {string} email - 邮箱地址
 * @param {Object} credentials - 邮箱凭证 { client_id, refresh_token }
 * @param {Object} options - 配置选项
 * @param {string} options.sessionId - 会话ID
 * @param {string} options.excludeCode - 排除的验证码
 * @param {number} options.maxRetries - 最大重试次数
 * @param {number} options.interval - 轮询间隔
 * @param {Function} options.onProgress - 进度回调
 * @returns {Promise<{success: boolean, type: string, email: string, code: string, duration: number, verificationId: number}>}
 */
async function fetchCode(email, credentials, options = {}) {
    const {
        sessionId = `email-${Date.now()}`,
        excludeCode = '',
        maxRetries = 30,
        interval = 5000,
        onProgress = null
    } = options;
    
    const startTime = Date.now();
    const normalizedEmail = email.toLowerCase().trim();
    
    console.log('='.repeat(50));
    console.log(`[EmailCode] 获取邮箱验证码`);
    console.log(`[EmailCode] 邮箱: ${normalizedEmail}`);
    console.log(`[EmailCode] 会话ID: ${sessionId}`);
    console.log('='.repeat(50));
    
    let verificationId = null;
    
    try {
        // 验证参数
        if (!credentials?.client_id || !credentials?.refresh_token) {
            throw new Error('缺少邮箱凭证: client_id 和 refresh_token');
        }
        
        // 创建验证码记录
        verificationId = await db.insert(`
            INSERT INTO sms_verification_logs 
            (phone, service_type, session_id, request_id, status)
            VALUES (?, ?, ?, ?, ?)
        `, [normalizedEmail, SERVICE_TYPE, sessionId, null, 'pending']);
        
        // 获取验证码
        const code = await wremailModule.fetchEmailCode({
            email: normalizedEmail,
            clientId: credentials.client_id,
            refreshToken: credentials.refresh_token,
            excludeCode,
            maxRetries,
            interval,
            onProgress: async (round, total) => {
                if (onProgress && typeof onProgress === 'function') {
                    await onProgress(round, total);
                }
            }
        });
        
        const duration = Date.now() - startTime;
        
        // 更新记录
        await db.updateSmsVerification(verificationId, {
            code,
            status: 'success',
            duration_ms: duration
        });
        
        console.log('='.repeat(50));
        console.log(`[EmailCode] ✅ 邮箱验证码获取成功`);
        console.log(`[EmailCode] 验证码: ${code}`);
        console.log(`[EmailCode] 耗时: ${Math.round(duration / 1000)}s`);
        console.log('='.repeat(50));
        
        return {
            success: true,
            type: SERVICE_TYPE,
            email: normalizedEmail,
            code,
            duration,
            verificationId
        };
        
    } catch (error) {
        const duration = Date.now() - startTime;
        
        // 更新失败记录
        if (verificationId) {
            await db.updateSmsVerification(verificationId, {
                status: 'failed',
                error_message: error.message,
                duration_ms: duration
            });
        }
        
        console.error('='.repeat(50));
        console.error(`[EmailCode] ❌ 邮箱验证码获取失败`);
        console.error(`[EmailCode] 错误: ${error.message}`);
        console.error(`[EmailCode] 耗时: ${Math.round(duration / 1000)}s`);
        console.error('='.repeat(50));
        
        return {
            success: false,
            type: SERVICE_TYPE,
            email: normalizedEmail,
            error: error.message,
            duration,
            verificationId
        };
    }
}

/**
 * 验证邮箱 API 可用性
 * 
 * @param {string} clientId - API client_id
 * @param {string} refreshToken - API refresh_token
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function verifyApi(clientId, refreshToken) {
    console.log('[EmailCode] 验证 API 连接...');
    
    if (!clientId || !refreshToken) {
        return { success: false, message: '缺少 client_id 或 refresh_token' };
    }
    
    try {
        const result = await emailApi.getEmailList('test@example.com', clientId, refreshToken);
        
        if (result.success !== false) {
            console.log(`[EmailCode] ✅ API 验证成功`);
            return { success: true, message: 'API 连接正常' };
        }
        
        return { success: false, message: 'API 返回错误' };
        
    } catch (error) {
        console.error(`[EmailCode] ❌ API 验证失败: ${error.message}`);
        return { success: false, message: error.message };
    }
}

/**
 * 获取验证码记录
 * 
 * @param {string} email - 邮箱地址
 * @returns {Promise<Object|null>}
 */
async function getVerificationRecord(email) {
    const normalizedEmail = email.toLowerCase().trim();
    return await db.getSmsVerification(normalizedEmail, SERVICE_TYPE);
}

module.exports = {
    SERVICE_TYPE,
    fetchCode,
    verifyApi,
    getVerificationRecord
};

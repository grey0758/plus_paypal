/**
 * wyx66 邮件 API 模块
 * 使用 wyx66 API 获取邮件验证码
 * API 地址: https://app.wyx66.com
 * 
 * 功能:
 * - 通过 fetch API 获取邮件验证码
 * - 轮询机制确保获取最新验证码
 * - 自动过滤 OpenAI 相关邮件
 * - 支持排除已使用的验证码
 */

const axios = require('axios');

// 配置
const CONFIG = {
    apiBase: process.env.IMAP_API_BASE || 'https://app.wyx66.com',
    refreshUrl: '/api/emails/refresh',
    listUrl: '/api/emails'
};

/**
 * 使用 wyx66 API 获取邮件验证码
 * 
 * @param {Object} options - 配置选项
 * @param {string} options.email - 邮箱地址
 * @param {string} options.clientId - wyx66 API client_id
 * @param {string} options.refreshToken - wyx66 API refresh_token
 * @param {string} options.excludeCode - 排除的验证码（已使用过的）
 * @param {number} options.maxRetries - 最大重试次数（默认30轮）
 * @param {number} options.interval - 轮询间隔(毫秒，默认5000ms)
 * @param {Function} options.onProgress - 进度回调函数
 * @param {Function} options.onResend - 需要重新发送验证码时的回调
 * @returns {Promise<string>} 验证码
 */
async function fetchEmailCode(options) {
    const {
        email,
        clientId,
        refreshToken,
        excludeCode = '',
        maxRetries = 30,
        interval = 5000,
        onProgress = null,
        onResend = null
    } = options;
    
    if (!email || !clientId || !refreshToken) {
        throw new Error('缺少必要参数: email, clientId, refreshToken');
    }
    
    const normalizedEmail = email.toLowerCase().trim();
    const refreshUrl = `${CONFIG.apiBase}${CONFIG.refreshUrl}`;
    
    console.log(`[wyx66] 开始获取验证码: ${normalizedEmail}`);
    console.log(`[wyx66] API: ${refreshUrl}`);
    
    let pollRound = 0;
    let lastResendAt = 0;
    let consecutiveEmptyCount = 0;
    
    while (pollRound < maxRetries) {
        pollRound++;
        
        // 进度回调
        if (onProgress && typeof onProgress === 'function') {
            await onProgress(pollRound, maxRetries);
        }
        
        // 每10轮打印一次
        if (pollRound === 1 || pollRound % 10 === 0) {
            console.log(`[wyx66] 轮询中 ${pollRound}/${maxRetries}...`);
        }
        
        try {
            const response = await axios.post(refreshUrl, {
                email_address: normalizedEmail,
                client_id: clientId,
                refresh_token: refreshToken,
                folder: 'inbox',
                token_type: 'o2'
            }, {
                timeout: 20000,
                headers: {
                    accept: 'application/json, text/plain, */*',
                    'content-type': 'application/json',
                    origin: CONFIG.apiBase,
                    referer: `${CONFIG.apiBase}/`
                },
                validateStatus: () => true
            });
            
            const httpStatus = response.status;
            const apiSuccess = response.data?.success;
            const messages = response.data?.data || response.data?.messages || [];
            const msgCount = Array.isArray(messages) ? messages.length : 0;
            
            // 过滤 OpenAI 邮件
            const openaiMessages = Array.isArray(messages)
                ? messages.filter(m => {
                    const subject = m?.subject || '';
                    const from = m?.from || '';
                    const emailField = m?.email || m?.targetEmail || '';
                    const service = m?.service || '';
                    
                    const isOpenAI = /verification|openai|chatgpt/i.test(subject) || /openai/i.test(from);
                    const emailPrefix = normalizedEmail.split('@')[0].toLowerCase();
                    const emailMatch = emailField ? emailField.toLowerCase().includes(emailPrefix) : true;
                    
                    return isOpenAI && emailMatch;
                })
                : [];
            
            // 每10轮打印详情
            if (pollRound === 1 || pollRound % 10 === 0) {
                console.log(`[wyx66] HTTP=${httpStatus} 总邮件=${msgCount} OpenAI邮件=${openaiMessages.length}`);
            }
            
            // 检查 API 错误
            if (httpStatus === 401 || httpStatus === 403 || httpStatus === 500 || apiSuccess === false) {
                console.warn(`[wyx66] API 认证/服务错误: HTTP=${httpStatus} success=${apiSuccess}`);
                if (pollRound >= 5) {
                    throw new Error(`wyx66 API 认证失败，请检查 client_id 和 refresh_token`);
                }
            }
            
            if (httpStatus >= 200 && httpStatus < 300 && apiSuccess !== false) {
                // 有邮件
                if (msgCount > 0) {
                    consecutiveEmptyCount = 0;
                    
                    if (openaiMessages.length > 0) {
                        // 按时间排序
                        const sorted = [...openaiMessages].sort((a, b) => {
                            const timeA = new Date(a.received_time || a.date || 0).getTime();
                            const timeB = new Date(b.received_time || b.date || 0).getTime();
                            return timeB - timeA;
                        });
                        
                        // 提取验证码
                        for (const msg of sorted) {
                            const subject = msg.subject || '';
                            const bodyPreview = msg.body_preview || '';
                            const body = msg.body || '';
                            const text = `${subject} ${bodyPreview} ${body}`;
                            
                            // 尝试多种验证码格式
                            const patterns = [
                                /\b(\d{6})\b/,           // 6位数字
                                /\b(\d{4})\b/,           // 4位数字
                                /code[为是为：:\s]+(\d+)/i,
                                /验证码[为是为：:\s]*(\d+)/i,
                            ];
                            
                            for (const pattern of patterns) {
                                const match = text.match(pattern);
                                if (match && match[1] && match[1] !== String(excludeCode || '')) {
                                    const code = match[1];
                                    console.log(`[wyx66] 验证码: ${code} (第${pollRound}轮)`);
                                    return code;
                                }
                            }
                        }
                        
                        // 有 OpenAI 邮件但没找到验证码
                        if (pollRound === 1 || pollRound % 5 === 0) {
                            console.log(`[wyx66] 有${openaiMessages.length}封OpenAI邮件，但未匹配到验证码`);
                            console.log(`    最新邮件主题: ${sorted[0]?.subject || 'N/A'}`);
                            console.log(`    body_preview: ${(sorted[0]?.body_preview || '').substring(0, 100)}`);
                        }
                    } else if (pollRound === 1 || pollRound % 10 === 0) {
                        // 有邮件但没有 OpenAI 邮件
                        const subjects = messages.slice(0, 3).map((m, i) => `[${i}] ${(m.subject || '(无)').substring(0, 50)}`).join(' | ');
                        console.log(`[wyx66] 有${msgCount}封邮件但无OpenAI邮件: ${subjects}`);
                    }
                } else {
                    // 空邮箱
                    consecutiveEmptyCount++;
                    if (consecutiveEmptyCount === 3 || consecutiveEmptyCount % 30 === 0) {
                        console.log(`[wyx66] 连续${consecutiveEmptyCount}轮为空，可能token过期或收件箱为空`);
                    }
                }
            }
            
            // 每30秒触发一次重新发送回调
            if (excludeCode && onResend && pollRound % 6 === 0) {
                const now = Date.now();
                if (now - lastResendAt >= 28000) {
                    lastResendAt = now;
                    console.log(`[wyx66] 超过30秒未收到验证码，触发重新发送...`);
                    await onResend();
                }
            }
        } catch (error) {
            if (pollRound === 1 || pollRound % 10 === 0) {
                console.warn(`[wyx66] API请求异常: ${error.message}`);
            }
            
            // 网络错误检查
            if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
                throw new Error(`无法连接到 wyx66 API: ${error.message}`);
            }
        }
        
        // 等待
        await new Promise(r => setTimeout(r, interval));
    }
    
    throw new Error(`验证码获取超时（${maxRetries}轮内未收到）`);
}

/**
 * 获取邮件列表（用于调试）
 * 
 * @param {string} email - 邮箱地址
 * @param {string} clientId - wyx66 API client_id
 * @param {string} refreshToken - wyx66 API refresh_token
 * @returns {Promise<object>} 邮件列表信息
 */
async function getEmailList(email, clientId, refreshToken) {
    const normalizedEmail = email.toLowerCase().trim();
    const listUrl = `${CONFIG.apiBase}${CONFIG.refreshUrl}`;
    
    try {
        const response = await axios.post(listUrl, {
            email_address: normalizedEmail,
            client_id: clientId,
            refresh_token: refreshToken,
            folder: 'inbox',
            token_type: 'o2'
        }, {
            timeout: 20000,
            headers: {
                accept: 'application/json, text/plain, */*',
                'content-type': 'application/json',
                origin: CONFIG.apiBase,
                referer: `${CONFIG.apiBase}/`
            }
        });
        
        return {
            success: response.data?.success,
            total: (response.data?.data || response.data?.messages || []).length,
            messages: response.data?.data || response.data?.messages || []
        };
    } catch (error) {
        throw new Error(`获取邮件列表失败: ${error.message}`);
    }
}

/**
 * 提取验证码的辅助函数
 * 
 * @param {string} text - 包含验证码的文本
 * @param {string} excludeCode - 排除的验证码
 * @returns {string|null} 提取的验证码或 null
 */
function extractCode(text, excludeCode = '') {
    const patterns = [
        /\b(\d{6})\b/,           // 6位数字
        /\b(\d{4})\b/,           // 4位数字
        /code[为是为：:\s]+(\d+)/i,
        /验证码[为是为：:\s]*(\d+)/i,
    ];
    
    for (const pattern of patterns) {
        const match = text.match(pattern);
        if (match && match[1] && match[1] !== String(excludeCode || '')) {
            return match[1];
        }
    }
    return null;
}

module.exports = {
    CONFIG,
    fetchEmailCode,
    getEmailList,
    extractCode
};

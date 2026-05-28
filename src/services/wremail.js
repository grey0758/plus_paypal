/**
 * wremail-module.js - 获取一天内最新 ChatGPT 验证码
 * 轮询直到找到新验证码，有新验证码出现时立即返回
 *
 * API 响应码:
 *   200 = 有邮件
 *   201 = token 过期/无效
 *   202 = 收件箱为空
 *   203 = 账号/密码错误
 */

const axios = require('axios');

const API_BASE = 'http://wremail.cc/api';
const POLL_INTERVAL = 10000;
const MAX_ROUNDS = 288; // 24小时
const MAX_EMAIL_NUM = 2; // API 最大只能为 2

// 特殊错误类：token 失效
class TokenExpiredError extends Error {
    constructor(message, email) {
        super(message);
        this.name = 'TokenExpiredError';
        this.email = email;
    }
}

/**
 * 从邮件内容中提取6位验证码
 */
function extractCode(text) {
    if (!text) return null;
    const patterns = [
        /(?:\n|^)\s*(\d{6})\s*(?:\n|$)/,
        /(?:code|verification|代码|验证码|kode)[^\d]{0,20}(\d{6})\b/i,
        /(?:\n|^):\s*(\d{6})(?:\s|$)/,
        /\b(\d{6})\b/,
    ];
    for (const re of patterns) {
        const m = text.match(re);
        if (!m) continue;
        const code = m[1] || m[0];
        if (code.length !== 6) continue;
        if (/^0{6}$/.test(code) || code === '123456') continue;
        return code;
    }
    return null;
}

/**
 * 轮询获取验证码
 * @param {string} email
 * @param {string} clientId
 * @param {string} refreshToken
 * @param {function} onRound - 每轮回调 (round) => void
 * @returns {Promise<{code: string, emailDate: string}|null>}
 */
/**
 * 健康检查：测试 token 是否有效（不轮询，只查一次）
 * @returns {{ ok: boolean, emailCount: number, error: string|null }}
 */
async function healthCheck(email, clientId, refreshToken) {
    try {
        const params = new URLSearchParams({
            email,
            clientId,
            refreshToken,
            num: '1',
            boxType: '1',
        });
        const resp = await axios.get(`${API_BASE}/GetLastEmails?${params}`, {
            timeout: 15000,
            headers: {
                accept: 'application/json',
                referer: 'http://wremail.cc/auth.html',
            }
        });

        const code = resp.data?.code;
        const msg = resp.data?.message || '';
        const data = resp.data?.data || [];

        if (code === 200) {
            return { ok: true, emailCount: data.length, error: null };
        } else if (code === 201) {
            return { ok: false, emailCount: 0, error: 'Token过期或无效' };
        } else if (code === 202) {
            return { ok: true, emailCount: 0, error: null };
        } else if (code === 203) {
            return { ok: false, emailCount: 0, error: '账号/密码错误' };
        } else {
            return { ok: false, emailCount: 0, error: msg.substring(0, 100) };
        }
    } catch (e) {
        return { ok: false, emailCount: 0, error: e.message };
    }
}

/**
 * 轮询获取验证码
 * @param {string} email
 * @param {string} clientId
 * @param {string} refreshToken
 * @param {function} onRound - 每轮回调 (round) => void
 * @returns {Promise<{code: string, emailDate: string}|null>}
 * @throws {TokenExpiredError} 当 token 失效时抛出
 */
async function getCode(email, clientId, refreshToken, onRound) {
    let lastCode = null;
    let lastCodeTime = 0;
    let tokenExpiredReported = false;

    for (let round = 1; round <= MAX_ROUNDS; round++) {
        if (onRound) onRound(round);

        try {
            const params = new URLSearchParams({
                email,
                clientId,
                refreshToken,
                num: String(MAX_EMAIL_NUM),
                boxType: '1',
            });

            const resp = await axios.get(`${API_BASE}/GetLastEmails?${params}`, {
                timeout: 15000,
                headers: {
                    accept: 'application/json',
                    referer: 'http://wremail.cc/auth.html',
                }
            });

            const code = resp.data?.code;
            const message = resp.data?.message || '';

            // Token 失效：Graph 和 IMAP 都不可用
            if (code === 201) {
                if (!tokenExpiredReported) {
                    console.warn(`[wremail] Token 失效 (${email}), 错误: ${message.substring(0, 120)}`);
                    tokenExpiredReported = true;
                }
                if (round >= 3) {
                    throw new TokenExpiredError(`Token 失效无法获取邮件: ${message.substring(0, 100)}`, email);
                }
                await sleep(POLL_INTERVAL);
                continue;
            }

            // 收件箱为空，继续轮询
            if (code === 202) {
                if (round % 30 === 0) console.log(`[wremail] 第${round}轮: 收件箱为空`);
                await sleep(POLL_INTERVAL);
                continue;
            }

            // 账号/密码错误，不可恢复
            if (code === 203) {
                throw new Error(`wremail 账号错误: ${message.substring(0, 100)}`);
            }

            // 非 200 也非上述情况，跳过本轮
            if (code !== 200) {
                if (round % 30 === 0) console.warn(`[wremail] 未知响应码 ${code}: ${message.substring(0, 80)}`);
                await sleep(POLL_INTERVAL);
                continue;
            }

            const msgs = resp.data?.data || [];
            if (!msgs.length) {
                if (round % 30 === 0) console.log(`[wremail] 第${round}轮: 收件箱为空`);
                await sleep(POLL_INTERVAL);
                continue;
            }

            const dayAgo = Date.now() - 86400000;
            let newestCode = null;
            let newestTime = 0;

            for (const msg of msgs) {
                const msgTime = new Date(msg.Date || 0).getTime();
                if (msgTime < dayAgo) continue;

                const from = (msg.From || '').toLowerCase();
                if (!/openai|tm\d*\.openai/i.test(from)) continue;

                const subject = msg.Subject || '';
                const body = (msg.Body || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
                const combined = subject + '\n' + body;

                const code = extractCode(combined);
                if (!code) continue;

                if (msgTime > newestTime) {
                    newestTime = msgTime;
                    newestCode = code;
                }
            }

            if (newestCode) {
                if (newestCode !== lastCode) {
                    lastCode = newestCode;
                    lastCodeTime = newestTime;
                    console.log(`[wremail] 收到新验证码: ${newestCode} (${new Date(newestTime).toLocaleString()})`);
                }
                if (Date.now() - lastCodeTime > 5000) {
                    return { code: lastCode, emailDate: new Date(lastCodeTime).toISOString() };
                }
            } else {
                if (round === 1) console.log(`[wremail] 第${round}轮: 未找到验证码，等待新邮件...`);
            }

        } catch (e) {
            if (e instanceof TokenExpiredError) throw e;
            if (round % 20 === 0) console.warn(`[wremail] 第${round}轮: ${e.message}`);
        }

        await sleep(POLL_INTERVAL);
    }

    console.log(`[wremail] 24小时内未找到验证码`);
    return null;
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

module.exports = { getCode, healthCheck, TokenExpiredError };

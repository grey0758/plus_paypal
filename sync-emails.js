/**
 * 邮箱数据同步脚本
 * 从远程数据库提取邮箱数据，保存到本地 JSON 文件，并测试 wyx66 API
 * 
 * 使用 Node.js 原生模块，无需额外依赖
 */

const mysql = require('mysql2/promise');
const https = require('https');
const fs = require('fs');
const path = require('path');

// ==================== 数据库配置 ====================

// 远程数据库配置（对方）
const REMOTE_DB = {
    host: '103.73.161.157',
    port: 3306,
    user: 'plus_app',
    password: 'cwaQT9Zi2WkGHABtzrs5JuUMv1pb',
    database: 'plus_papay',
    connectionLimit: 5
};

// 本地数据文件路径
const LOCAL_DB_PATH = path.join(__dirname, 'local_emails.json');

// wyx66 API 配置
const WYX66_API = {
    baseUrl: 'https://app.wyx66.com',
    clientId: '9e5f94bc-e8a4-4e73-b8be-63364c29d753',
    refreshToken: 'M.C526_BL2.0.U.-Cm!JaJR4UCQ5LM6JA2H1QTAUqXkG5Fxti6vbUQytBKT9e9Nrr4U5GH9KYyUYoUIngC!M*Q*hgxEVHVFUrCpBsglyjNXRbDfKuD8NipFGNC9ArY4eP0c3*hIMmuvqgJECpKUv9y1CeJVUKK0f!5J8rgV6xqx8HbdiIf4HMHORsQ6uw7v!x*hhKgXQI0nFr83x0lbBkE9WwSvYpT5G2LjZCRDHnsuuq3SU2V3K62dLbuocNfnO9PEaWlk4gTvaWlrSoLI9tkf4mgYFR!V6bQLEjJGsieaN*zVXqKXyulw1vulHkniBxfGfCbThUKS0r57QSucjJr3aiq*mUR8H8NtsFPat8hB65VUF7s3F!ruGB2d5vQBu9tjsDvPIs4uzUW0HbdHV8Hixnyt0fcJK*tiF48MegyS5thvpCPWiEtIaA1ngMxKPe!7zlH6mc77jmCt2Sg$$'
};

// ==================== HTTP 请求 ====================

function httpsPost(url, data, headers = {}) {
    return new Promise((resolve, reject) => {
        const urlObj = new URL(url);
        const options = {
            hostname: urlObj.hostname,
            port: urlObj.port || 443,
            path: urlObj.pathname + urlObj.search,
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json',
                'Origin': `https://${urlObj.hostname}`,
                'Referer': `https://${urlObj.hostname}/`,
                ...headers
            }
        };

        const req = https.request(options, (res) => {
            let body = '';
            res.on('data', chunk => body += chunk);
            res.on('end', () => {
                try {
                    resolve({ status: res.statusCode, data: JSON.parse(body) });
                } catch (e) {
                    resolve({ status: res.statusCode, data: body });
                }
            });
        });

        req.on('error', reject);
        req.setTimeout(20000, () => {
            req.destroy();
            reject(new Error('请求超时'));
        });
        req.write(JSON.stringify(data));
        req.end();
    });
}

// ==================== 本地存储 ====================

let localEmails = [];

/**
 * 加载本地数据
 */
function loadLocalData() {
    try {
        if (fs.existsSync(LOCAL_DB_PATH)) {
            const data = fs.readFileSync(LOCAL_DB_PATH, 'utf8');
            localEmails = JSON.parse(data);
            console.log(`[本地DB] 已加载 ${localEmails.length} 条邮箱记录`);
        } else {
            localEmails = [];
            console.log('[本地DB] 新建本地数据库');
        }
    } catch (error) {
        console.error(`[错误] 加载本地数据失败: ${error.message}`);
        localEmails = [];
    }
}

/**
 * 保存本地数据
 */
function saveLocalData() {
    try {
        fs.writeFileSync(LOCAL_DB_PATH, JSON.stringify(localEmails, null, 2), 'utf8');
        console.log(`[本地DB] 数据已保存 (${localEmails.length} 条记录)`);
    } catch (error) {
        console.error(`[错误] 保存本地数据失败: ${error.message}`);
    }
}

/**
 * 获取本地数据库统计
 */
function getLocalStats() {
    const total = localEmails.length;
    const registered = localEmails.filter(e => e.registered === 1).length;
    const active = localEmails.filter(e => e.is_active === 1).length;
    
    console.log('\n========== 本地数据库统计 ==========');
    console.log(`总邮箱数: ${total}`);
    console.log(`已注册: ${registered}`);
    console.log(`未注册: ${total - registered}`);
    console.log(`激活状态: ${active}`);
    console.log('====================================\n');
    
    return { total, registered, active };
}

// ==================== 数据库连接 ====================

let remotePool = null;

/**
 * 获取远程数据库连接池
 */
function getRemotePool() {
    if (!remotePool) {
        remotePool = mysql.createPool(REMOTE_DB);
        console.log(`[远程DB] 连接池已创建: ${REMOTE_DB.host}:${REMOTE_DB.port}/${REMOTE_DB.database}`);
    }
    return remotePool;
}

/**
 * 关闭所有连接
 */
async function closeAll() {
    if (remotePool) {
        await remotePool.end();
        remotePool = null;
        console.log('[远程DB] 连接池已关闭');
    }
    saveLocalData();
    console.log('[完成] 所有连接已关闭');
}

// ==================== 核心功能 ====================

/**
 * 从远程数据库获取所有邮箱数据
 */
async function fetchRemoteEmails() {
    const pool = getRemotePool();
    console.log('\n[步骤1] 正在从远程数据库获取邮箱数据...');
    
    try {
        const [rows] = await pool.execute(`
            SELECT id, email, password, client_id, refresh_token, registered, registered_at,
                   in_use, locked_at, locked_by, sort_order, is_active, created_at, updated_at
            FROM pool_emails
            ORDER BY id ASC
        `);
        
        console.log(`[成功] 获取到 ${rows.length} 条邮箱记录`);
        return rows;
    } catch (error) {
        console.error(`[失败] 获取远程邮箱失败: ${error.message}`);
        throw error;
    }
}

/**
 * 同步邮箱数据到本地
 */
async function syncEmailsToLocal(remoteEmails) {
    console.log('\n[步骤2] 正在同步邮箱数据到本地...');
    
    if (remoteEmails.length === 0) {
        console.log('[跳过] 没有邮箱需要同步');
        return { inserted: 0, updated: 0, skipped: 0 };
    }
    
    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    
    for (const email of remoteEmails) {
        const existingIndex = localEmails.findIndex(e => e.email === email.email);
        
        if (existingIndex >= 0) {
            // 更新
            localEmails[existingIndex] = {
                ...localEmails[existingIndex],
                password: email.password || '',
                client_id: email.client_id || '',
                refresh_token: email.refresh_token || '',
                registered: email.registered || 0,
                registered_at: email.registered_at ? String(email.registered_at) : null,
                in_use: email.in_use || 0,
                locked_at: email.locked_at ? String(email.locked_at) : null,
                locked_by: email.locked_by || null,
                sort_order: email.sort_order || 0,
                is_active: email.is_active !== undefined ? email.is_active : 1,
                updated_at: new Date().toISOString()
            };
            updated++;
        } else {
            // 新增
            localEmails.push({
                id: email.id,
                email: email.email,
                password: email.password || '',
                client_id: email.client_id || '',
                refresh_token: email.refresh_token || '',
                registered: email.registered || 0,
                registered_at: email.registered_at ? String(email.registered_at) : null,
                in_use: email.in_use || 0,
                locked_at: email.locked_at ? String(email.locked_at) : null,
                locked_by: email.locked_by || null,
                sort_order: email.sort_order || 0,
                is_active: email.is_active !== undefined ? email.is_active : 1,
                created_at: email.created_at ? String(email.created_at) : new Date().toISOString(),
                updated_at: new Date().toISOString()
            });
            inserted++;
        }
    }
    
    saveLocalData();
    console.log(`[成功] 同步完成: 新增=${inserted}, 更新=${updated}, 跳过=${skipped}`);
    return { inserted, updated, skipped };
}

/**
 * 显示邮箱数据示例
 */
function showEmailSamples(count = 5) {
    if (localEmails.length === 0) {
        console.log('[提示] 本地数据库暂无数据');
        return;
    }
    
    console.log('\n========== 邮箱数据示例 ==========');
    localEmails.slice(0, count).forEach((row, i) => {
        console.log(`\n[${i + 1}] ${row.email}`);
        console.log(`    client_id: ${row.client_id || '(空)'}`);
        console.log(`    refresh_token: ${row.refresh_token ? '[已配置]' : '(空)'}`);
        console.log(`    registered: ${row.registered ? '是' : '否'}`);
        console.log(`    is_active: ${row.is_active ? '激活' : '未激活'}`);
    });
    console.log('\n================================\n');
}

/**
 * 随机获取一个未注册的邮箱
 */
function getRandomUnregisteredEmail() {
    const available = localEmails.filter(e => 
        e.registered === 0 && e.is_active === 1 && e.in_use === 0
    );
    
    if (available.length === 0) {
        console.log('[警告] 没有找到未注册的可用邮箱');
        return null;
    }
    
    const randomIndex = Math.floor(Math.random() * available.length);
    return available[randomIndex];
}

/**
 * 测试 wyx66 API 获取邮件
 */
async function testWyx66Api(email) {
    console.log(`\n[步骤3] 测试 wyx66 API...`);
    console.log(`测试邮箱: ${email.email}`);
    
    // 使用邮箱自带的 client_id 和 refresh_token
    const clientId = email.client_id || WYX66_API.clientId;
    const refreshToken = email.refresh_token || WYX66_API.refreshToken;
    
    if (!clientId || !refreshToken) {
        console.log('[跳过] 该邮箱没有配置 wyx66 凭证');
        console.log(`  client_id: ${clientId || '(空)'}`);
        console.log(`  refresh_token: ${refreshToken ? '[已配置]' : '(空)'}`);
        return { success: false, reason: 'missing_credentials' };
    }
    
    try {
        console.log('\n发送 API 请求...');
        const response = await httpsPost(
            `${WYX66_API.baseUrl}/api/emails/refresh`,
            {
                email_address: email.email.toLowerCase(),
                client_id: clientId,
                refresh_token: refreshToken,
                folder: 'inbox',
                token_type: 'o2'
            }
        );
        
        console.log(`HTTP 状态: ${response.status}`);
        console.log(`API 响应:`, JSON.stringify(response.data, null, 2).substring(0, 800));
        
        if (response.data?.success !== false) {
            const messages = response.data?.data || response.data?.messages || [];
            console.log(`\n[成功] API 调用成功!`);
            console.log(`邮件数量: ${messages.length}`);
            
            if (messages.length > 0) {
                console.log('\n邮件列表:');
                messages.slice(0, 5).forEach((msg, i) => {
                    console.log(`  [${i + 1}] 主题: ${msg.subject || '(无)'}`);
                    console.log(`      发件人: ${msg.from || '(无)'}`);
                    console.log(`      时间: ${msg.received_time || msg.date || '(无)'}`);
                });
            }
            
            return { success: true, messageCount: messages.length };
        } else {
            console.log(`\n[失败] API 返回错误: ${response.data?.message || '未知错误'}`);
            return { success: false, reason: response.data?.message || 'api_error' };
        }
    } catch (error) {
        console.log(`\n[失败] API 请求异常: ${error.message}`);
        return { success: false, reason: error.message };
    }
}

// ==================== 主函数 ====================

async function main() {
    console.log('========================================');
    console.log('   邮箱数据同步与测试工具');
    console.log('========================================\n');
    
    // 处理进程退出
    process.on('SIGINT', async () => {
        console.log('\n\n正在关闭连接...');
        await closeAll();
        process.exit(0);
    });
    
    try {
        // 加载本地数据
        loadLocalData();
        
        // 步骤1: 获取远程邮箱数据
        const remoteEmails = await fetchRemoteEmails();
        
        if (remoteEmails.length === 0) {
            console.log('[结束] 远程数据库没有邮箱数据');
            await closeAll();
            return;
        }
        
        // 步骤2: 同步到本地
        const syncResult = await syncEmailsToLocal(remoteEmails);
        
        // 显示统计
        getLocalStats();
        
        // 显示数据示例
        showEmailSamples(5);
        
        // 步骤3: 随机测试一个邮箱
        const testEmail = getRandomUnregisteredEmail();
        
        if (testEmail) {
            const testResult = await testWyx66Api(testEmail);
            
            console.log('\n========== 测试结果 ==========');
            if (testResult.success) {
                console.log('状态: API 可用');
                console.log(`邮件数量: ${testResult.messageCount}`);
            } else {
                console.log('状态: API 异常');
                console.log(`原因: ${testResult.reason}`);
            }
            console.log('==============================\n');
        }
        
        console.log('[完成] 所有任务执行完毕!');
        console.log(`本地数据库文件: ${LOCAL_DB_PATH}`);
        
    } catch (error) {
        console.error(`\n[致命错误] ${error.message}`);
        console.error(error.stack);
    } finally {
        await closeAll();
    }
}

// 执行
main();

/**
 * 手机号导入脚本
 * 从其他数据库或 CSV 文件导入手机号到本地数据库
 * 
 * 使用方式:
 * 
 * // 从 CSV 文件导入
 * node import-phones.js --type=paypal --file=phones.csv
 * 
 * // 从外部数据库导入
 * node import-phones.js --type=oauth --source-db=xxx --sql="SELECT phone, api_key FROM..."
 * 
 * // 验证所有手机号的 API
 * node import-phones.js --type=paypal --verify
 * 
 * // 导出为 CSV
 * node import-phones.js --type=paypal --export=output.csv
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const db = require('./database-module');

// 命令行参数解析
function parseArgs() {
    const args = {};
    const argv = process.argv.slice(2);
    
    for (const arg of argv) {
        const match = arg.match(/^--([^=]+)(=(.+))?$/);
        if (match) {
            args[match[1]] = match[3] || true;
        }
    }
    
    return args;
}

// 导入 CSV 文件
async function importFromCSV(type, filepath) {
    console.log(`[Import] 从 CSV 导入 ${type} 手机号: ${filepath}`);
    
    if (!fs.existsSync(filepath)) {
        throw new Error(`文件不存在: ${filepath}`);
    }
    
    const content = fs.readFileSync(filepath, 'utf-8');
    const lines = content.split(/\r?\n/).filter(Boolean);
    
    if (lines.length === 0) {
        console.log('[Import] CSV 文件为空');
        return { imported: 0, skipped: 0 };
    }
    
    // 检测表头
    const header = lines[0].toLowerCase();
    const hasHeader = header.includes('phone') || header.includes('api_key') || header.includes('api_url');
    
    const startIndex = hasHeader ? 1 : 0;
    const dataLines = lines.slice(startIndex);
    
    let imported = 0;
    let skipped = 0;
    let errors = 0;
    
    for (let i = 0; i < dataLines.length; i++) {
        const line = dataLines[i].trim();
        if (!line) continue;
        
        try {
            const parts = line.split(',').map(p => p.trim().replace(/^["']|["']$/g, ''));
            
            if (parts.length < 1) {
                console.warn(`[Import] 第 ${i + startIndex + 1} 行格式错误`);
                skipped++;
                continue;
            }
            
            const phone = parts[0];
            const apiKey = parts[1] || process.env.SMS_API_KEY || '';
            const apiUrl = parts[2] || process.env.SMS_API_URL || 'https://api.sms-activate.org/stubs/handler_api.php';
            const country = parts[3] || (type === 'paypal' ? 'gb' : 'us');
            
            // 验证手机号格式
            if (!/^\+?\d{6,15}$/.test(phone)) {
                console.warn(`[Import] 第 ${i + startIndex + 1} 行手机号格式错误: ${phone}`);
                skipped++;
                continue;
            }
            
            // 保存到数据库
            if (type === 'paypal') {
                await db.savePayPalPhone({ phone, api_key: apiKey, api_url: apiUrl, country });
            } else {
                await db.saveOAuthPhone({ phone, api_key: apiKey, api_url: apiUrl, country });
            }
            
            imported++;
            
            if (imported % 100 === 0) {
                console.log(`[Import] 已导入: ${imported}/${dataLines.length}`);
            }
            
        } catch (error) {
            console.warn(`[Import] 第 ${i + startIndex + 1} 行错误: ${error.message}`);
            errors++;
        }
    }
    
    return { imported, skipped, errors, total: dataLines.length };
}

// 批量导入手机号（手动指定）
async function batchImport(type, phones) {
    console.log(`[Import] 批量导入 ${phones.length} 个 ${type} 手机号`);
    
    let imported = 0;
    let skipped = 0;
    
    for (const phoneData of phones) {
        try {
            const { phone, api_key, api_url, country } = phoneData;
            
            if (type === 'paypal') {
                await db.savePayPalPhone({
                    phone,
                    api_key: api_key || process.env.SMS_API_KEY || '',
                    api_url: api_url || process.env.SMS_API_URL || '',
                    country: country || 'gb'
                });
            } else {
                await db.saveOAuthPhone({
                    phone,
                    api_key: api_key || process.env.SMS_API_KEY || '',
                    api_url: api_url || process.env.SMS_API_URL || '',
                    country: country || 'us'
                });
            }
            
            imported++;
        } catch (error) {
            console.warn(`[Import] 导入失败: ${error.message}`);
            skipped++;
        }
    }
    
    return { imported, skipped };
}

// 验证手机号 API
async function verifyPhones(type) {
    console.log(`[Verify] 验证 ${type} 手机号 API...`);
    
    const { query } = db;
    const table = type === 'paypal' ? 'paypal_phones' : 'oauth_phones';
    
    const rows = await query(`SELECT id, phone, api_key, api_url FROM ${table} WHERE status = '可用'`);
    
    console.log(`[Verify] 共 ${rows.length} 个手机号待验证`);
    
    let valid = 0;
    let invalid = 0;
    
    for (const row of rows) {
        try {
            const axios = require('axios');
            const url = new URL(row.api_url);
            url.searchParams.set('api_key', row.api_key);
            url.searchParams.set('action', 'getBalance');
            
            const response = await axios.get(url.toString(), { timeout: 10000 });
            const data = String(response.data);
            
            if (data.includes('BALANCE:') || data.includes('balance')) {
                console.log(`[Verify] ✅ ${row.phone} - API 有效`);
                valid++;
            } else {
                console.warn(`[Verify] ❌ ${row.phone} - API 返回异常: ${data.substring(0, 50)}`);
                invalid++;
            }
        } catch (error) {
            console.warn(`[Verify] ❌ ${row.phone} - API 错误: ${error.message}`);
            invalid++;
        }
    }
    
    console.log(`[Verify] 完成: 有效=${valid}, 无效=${invalid}`);
    return { valid, invalid };
}

// 导出为 CSV
async function exportToCSV(type, filepath) {
    console.log(`[Export] 导出 ${type} 手机号为 CSV: ${filepath}`);
    
    const { query } = db;
    const table = type === 'paypal' ? 'paypal_phones' : 'oauth_phones';
    
    const rows = await query(`SELECT phone, phone_prefix, api_key, api_url, country, status, usage_count, success_count, fail_count FROM ${table}`);
    
    const header = 'phone,phone_prefix,api_key,api_url,country,status,usage_count,success_count,fail_count';
    const lines = [header];
    
    for (const row of rows) {
        const line = [
            row.phone,
            row.phone_prefix || '',
            row.api_key || '',
            row.api_url || '',
            row.country || '',
            row.status || '',
            row.usage_count || 0,
            row.success_count || 0,
            row.fail_count || 0
        ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',');
        
        lines.push(line);
    }
    
    fs.writeFileSync(filepath, lines.join('\n'), 'utf-8');
    console.log(`[Export] 已导出 ${rows.length} 条记录到: ${filepath}`);
    
    return rows.length;
}

// 显示统计信息
async function showStats(type) {
    console.log(`[Stats] ${type} 手机号统计:`);
    
    const { query } = db;
    const table = type === 'paypal' ? 'paypal_phones' : 'oauth_phones';
    
    const stats = await query(`
        SELECT 
            status,
            COUNT(*) as count,
            SUM(usage_count) as total_usage,
            SUM(success_count) as total_success,
            SUM(fail_count) as total_fail
        FROM ${table}
        GROUP BY status
    `);
    
    console.log('-' .repeat(50));
    console.log('状态          数量    总使用    成功    失败');
    console.log('-'.repeat(50));
    
    let totalCount = 0;
    for (const s of stats) {
        console.log(
            `${(s.status || '未知').padEnd(14)} ${String(s.count).padStart(6)} ${String(s.total_usage || 0).padStart(8)} ${String(s.total_success || 0).padStart(8)} ${String(s.total_fail || 0).padStart(8)}`
        );
        totalCount += s.count;
    }
    console.log('-'.repeat(50));
    console.log(`总计: ${totalCount}`);
    
    // 计算成功率
    const totalSuccess = stats.reduce((sum, s) => sum + (s.total_success || 0), 0);
    const totalUsage = stats.reduce((sum, s) => sum + (s.total_usage || 0), 0);
    
    if (totalUsage > 0) {
        const rate = ((totalSuccess / totalUsage) * 100).toFixed(1);
        console.log(`成功率: ${rate}%`);
    }
    
    return stats;
}

// 主函数
async function main() {
    const args = parseArgs();
    
    console.log('='.repeat(50));
    console.log('手机号导入工具');
    console.log('='.repeat(50));
    
    try {
        const type = args.type || 'paypal';
        
        if (!['paypal', 'oauth'].includes(type)) {
            console.error('[Error] type 必须是 paypal 或 oauth');
            process.exit(1);
        }
        
        // 统计
        if (args.stats) {
            await showStats(type);
            return;
        }
        
        // 从 CSV 导入
        if (args.file) {
            const result = await importFromCSV(type, args.file);
            console.log(`[Import] 完成: 导入=${result.imported}, 跳过=${result.skipped}, 错误=${result.errors || 0}`);
            await showStats(type);
            return;
        }
        
        // 验证
        if (args.verify) {
            await verifyPhones(type);
            return;
        }
        
        // 导出
        if (args.export) {
            const count = await exportToCSV(type, args.export);
            console.log(`[Export] 已导出 ${count} 条记录`);
            return;
        }
        
        // 显示帮助
        console.log(`
使用方式:
  node import-phones.js --type=paypal --file=phones.csv
  node import-phones.js --type=oauth --file=oauth_phones.csv
  node import-phones.js --type=paypal --verify
  node import-phones.js --type=oauth --stats
  node import-phones.js --type=paypal --export=output.csv

参数:
  --type=paypal|oauth    手机号类型 (必需)
  --file=xxx.csv        从 CSV 文件导入
  --verify              验证所有手机号的 API
  --stats               显示统计信息
  --export=xxx.csv      导出为 CSV 文件

CSV 格式:
  phone,api_key,api_url,country
  +447911123456,xxx_key,https://api.xxx.com/api.php,gb
  +1234567890,yyy_key,https://api.yyy.com/api.php,us

环境变量:
  SMS_API_KEY      默认 API Key
  SMS_API_URL      默认 API URL
`);
        
    } finally {
        await db.close();
    }
}

// 直接运行
if (require.main === module) {
    main().catch(console.error);
}

module.exports = {
    importFromCSV,
    batchImport,
    verifyPhones,
    exportToCSV,
    showStats
};

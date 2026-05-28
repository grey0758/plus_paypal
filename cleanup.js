/**
 * 清理脚本 - Cleanup
 *
 * 清理分散的旧日志和截图文件，统一保留在以下目录：
 *   snapshots/error/   - 错误截图（保留）
 *   snapshots/html/    - 错误 HTML 快照（保留）
 *   logs/run/          - 运行日志（保留）
 *   logs/error/        - 错误日志（保留）
 *   logs/cdp/          - CDP 日志（保留）
 *
 * 以下目录将被清理：
 *   debug-screenshots/   - 旧的截图目录
 *   logs/test_checkout_load/ - 旧截图
 *   logs/paypal_payment/    - 旧截图
 *   error-*.png / error-*.json 等根目录散落文件
 *
 * 使用方式:
 *   node cleanup.js           # 预览模式（不删除）
 *   node cleanup.js --dry    # 同上
 *   node cleanup.js --run    # 执行清理
 *   node cleanup.js --days 3 # 保留最近3天（默认7天）
 */

require('dotenv').config();

const fs = require('fs');
const path = require('path');

const KEEP_DAYS = parseInt(process.argv.find(a => a.startsWith('--days='))?.split('=')[1] || '7');
const DRY_RUN = !process.argv.includes('--run') && !process.argv.includes('--confirm');

const PROJECT_ROOT = path.join(__dirname);

// ==================== 保留路径 ====================

const SNAPSHOT_SUBDIRS = ['error', 'html', 'success'];
const LOG_SUBDIRS = ['run', 'error', 'cdp', 'manual'];

// 允许的根目录文件扩展名（不清理）
const ALLOWED_EXTENSIONS = new Set([
    '.js', '.json', '.md', '.txt', '.yaml', '.yml',
    '.env', '.example', '.lock'
]);

// 允许的根目录文件名（不清理）
const ALLOWED_ROOT_FILES = new Set([
    'package.json', 'package-lock.json', 'node_modules',
    '.gitignore', '.env.example', 'README.md', 'config.js',
    'db.js', 'index.js', 'orchestrator.js', 'cleanup.js',
    'browser-driver.js', 'error-tracker.js', 'paths.js',
    'check-phones.js', 'check-sms.js', 'check-status.js',
    'wremail-module.js', 'bitbrowser-module', 'gpt-login.js',
    'gpt-pay.js', 'gpt-paypal-module', 'data', 'logs',
    'BITBROWSER_B2PROXY_INTEGRATION.md', 'browser-pool.js',
    'cdp-driver.js', 'flow1-pipeline.js', 'browser-connect.js',
    'browser-jp.js', 'browser-manager.js', 'browser-us.js',
    'b2proxy.js', 'fix-payment.js', 'credit-card.js',
    'add-locked-at.js'
]);

// 根目录下的 screenshot 模式（删除）
const ROOT_SCREENSHOT_PATTERNS = [
    /^error-\d+\.png$/,
    /^error-\d+\.json$/,
    /^debug_homepage\.png$/,
    /^current-page-\d+\.png$/,
    /^[a-zA-Z_]+\.(png|json)$/  // 通用截图模式，如 "xxx.png"
];

// 需要清理的子目录（logs/ 下非保留的目录）
const LOG_CLEAN_DIRS = [
    'logs/test_checkout_load',
    'logs/paypal_payment',
    'logs/cdp-manual/screenshots',
];

// 需要清理的根目录
const CLEAN_ROOT_DIRS = [
    'debug-screenshots',
];

// ==================== 辅助函数 ====================

function getFiles(dir, extensions = []) {
    const result = [];
    if (!fs.existsSync(dir)) return result;
    try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                result.push(...getFiles(full, extensions));
            } else {
                if (extensions.length === 0 || extensions.some(ext => entry.name.endsWith(ext))) {
                    result.push(full);
                }
            }
        }
    } catch (_) {}
    return result;
}

function getAge(fullPath) {
    try {
        const stat = fs.statSync(fullPath);
        return (Date.now() - stat.mtimeMs) / (1000 * 60 * 60 * 24);
    } catch (_) {
        return 0;
    }
}

function deleteFile(fullPath) {
    try {
        fs.unlinkSync(fullPath);
        return true;
    } catch (e) {
        return false;
    }
}

function deleteDir(fullPath) {
    try {
        const files = fs.readdirSync(fullPath);
        if (files.length === 0) {
            fs.rmdirSync(fullPath);
            return true;
        }
        return false;
    } catch (e) {
        return false;
    }
}

// ==================== 清理逻辑 ====================

function cleanRootLevel() {
    let count = 0, totalSize = 0;
    let dry = DRY_RUN ? 'DRY ' : '';

    for (const entry of fs.readdirSync(PROJECT_ROOT, { withFileTypes: true })) {
        const name = entry.name;

        // 保留目录
        if (entry.isDirectory()) {
            const isDataDir = name === 'data' || name === 'logs' || name === 'node_modules' ||
                               name === 'debug-screenshots' || name === 'bitbrowser-module' ||
                               name === 'gpt-paypal-module' || name === '.git' ||
                               name === 'logs/cdp-driver';
            if (!isDataDir) continue;

            // 清理根目录下的特定目录
            if (CLEAN_ROOT_DIRS.includes(name)) {
                const files = getFiles(path.join(PROJECT_ROOT, name));
                const oldFiles = files.filter(f => getAge(f) > KEEP_DAYS);
                const oldSize = oldFiles.reduce((s, f) => {
                    try { return s + fs.statSync(f).size; } catch (_) { return s; }
                }, 0);

                if (oldFiles.length > 0) {
                    console.log(`  ${dry}[DIR] ${name}/ — ${oldFiles.length} 文件 (${formatSize(oldSize)}) 超过 ${KEEP_DAYS} 天`);
                    if (!DRY_RUN) {
                        for (const f of oldFiles) {
                            deleteFile(f) && count++;
                            totalSize += oldSize;
                        }
                        // 删除空目录
                        if (name !== 'logs/cdp-driver') {
                            const dirs = getFiles(path.join(PROJECT_ROOT, name)).length === 0;
                            if (dirs) { /* nothing to do */ }
                        }
                    }
                }
            }
            continue;
        }

        // 根目录散落的截图文件
        for (const pattern of ROOT_SCREENSHOT_PATTERNS) {
            if (pattern.test(name)) {
                const full = path.join(PROJECT_ROOT, name);
                const age = getAge(full);
                const size = fs.statSync(full).size;
                console.log(`  ${dry}[ROOT] ${name} (${formatSize(size)}, ${age.toFixed(1)}天前)`);
                if (!DRY_RUN) { deleteFile(full); count++; totalSize += size; }
                break;
            }
        }
    }
    return { count, totalSize };
}

function cleanLogsDir() {
    let count = 0, totalSize = 0;
    const dry = DRY_RUN ? 'DRY ' : '';
    const logsDir = path.join(PROJECT_ROOT, 'logs');

    if (!fs.existsSync(logsDir)) return { count, totalSize };

    // 清理 logs/ 下的特定旧子目录
    for (const cleanDir of LOG_CLEAN_DIRS) {
        const full = path.join(PROJECT_ROOT, cleanDir);
        if (!fs.existsSync(full)) continue;

        const files = getFiles(full);
        const oldFiles = files.filter(f => getAge(f) > KEEP_DAYS);
        const oldSize = oldFiles.reduce((s, f) => {
            try { return s + fs.statSync(f).size; } catch (_) { return s; }
        }, 0);

        if (oldFiles.length > 0) {
            console.log(`  ${dry}[DIR] ${cleanDir}/ — ${oldFiles.length} 文件 (${formatSize(oldSize)}) 超过 ${KEEP_DAYS} 天`);
            if (!DRY_RUN) {
                for (const f of oldFiles) { deleteFile(f) && count++; }
                totalSize += oldSize;
            }
        }
    }

    // 清理 logs/ 下的通用图片文件（超过 KEEP_DAYS 天）
    const allLogFiles = getFiles(logsDir, ['.png', '.jpg', '.jpeg', '.gif', '.webp']);
    const oldLogImgs = allLogFiles.filter(f => {
        const rel = path.relative(logsDir, f);
        const parts = rel.split(path.sep);
        const subdir = parts[0];
        // 跳过保留目录
        if (LOG_SUBDIRS.includes(subdir)) return false;
        // 其他目录的图片超过保留期则清理
        return getAge(f) > KEEP_DAYS;
    });

    const oldLogImgSize = oldLogImgs.reduce((s, f) => {
        try { return s + fs.statSync(f).size; } catch (_) { return s; }
    }, 0);

    if (oldLogImgs.length > 0) {
        console.log(`  ${dry}[IMG] logs/ 旧图片 — ${oldLogImgs.length} 文件 (${formatSize(oldLogImgSize)}) 超过 ${KEEP_DAYS} 天`);
        if (!DRY_RUN) {
            for (const f of oldLogImgs) { deleteFile(f) && count++; }
            totalSize += oldLogImgSize;
        }
    }

    return { count, totalSize };
}

function cleanCdpDriverLogs() {
    let count = 0, totalSize = 0;
    const dry = DRY_RUN ? 'DRY ' : '';
    const cdpDir = path.join(PROJECT_ROOT, 'logs', 'cdp-driver');

    if (!fs.existsSync(cdpDir)) return { count, totalSize };

    const files = getFiles(cdpDir, ['.log', '.json']);
    const oldFiles = files.filter(f => getAge(f) > KEEP_DAYS);
    const oldSize = oldFiles.reduce((s, f) => {
        try { return s + fs.statSync(f).size; } catch (_) { return s; }
    }, 0);

    if (oldFiles.length > 0) {
        console.log(`  ${dry}[CDP] logs/cdp-driver/ — ${oldFiles.length} 文件 (${formatSize(oldSize)}) 超过 ${KEEP_DAYS} 天`);
        if (!DRY_RUN) {
            for (const f of oldFiles) { deleteFile(f) && count++; }
            totalSize += oldSize;
        }
    }
    return { count, totalSize };
}

function showUnifiedPaths() {
    const paths = require('./src/core/paths');
    console.log('\n  统一后的目录结构:');
    console.log(`  snapshots/error/   → ${paths.SNAPSHOTS_ERROR_DIR}`);
    console.log(`  snapshots/html/    → ${paths.SNAPSHOTS_HTML_DIR}`);
    console.log(`  snapshots/success/ → (由 snapshots/SuccessDir 定义)`);
    console.log(`  logs/run/          → ${paths.LOGS_RUN_DIR}`);
    console.log(`  logs/error/        → ${paths.LOGS_ERROR_DIR}`);
    console.log(`  logs/cdp/          → ${paths.LOGS_CDP_DIR}`);
    console.log(`  logs/manual/       → (手动截图等)`);
}

function formatSize(bytes) {
    if (bytes < 1024) return bytes + 'B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + 'MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(1) + 'GB';
}

// ==================== 主函数 ====================

function main() {
    console.log('============================================================');
    console.log('  Cleanup 清理脚本');
    console.log(`  模式: ${DRY_RUN ? 'DRY RUN（预览，不删除）' : 'RUN（执行删除）'}`);
    console.log(`  保留期: ${KEEP_DAYS} 天`);
    console.log('============================================================\n');

    if (DRY_RUN) {
        console.log('  提示: 使用 --run 参数执行清理\n');
    }

    console.log('--- 根目录散落截图 ---');
    const rootResult = cleanRootLevel();
    if (rootResult.count === 0) console.log('  (无)');

    console.log('\n--- logs/ 下旧子目录 ---');
    const logsResult = cleanLogsDir();
    if (logsResult.count === 0) console.log('  (无)');

    console.log('\n--- logs/cdp-driver/ 旧日志 ---');
    const cdpResult = cleanCdpDriverLogs();
    if (cdpResult.count === 0) console.log('  (无)');

    const totalCount = rootResult.count + logsResult.count + cdpResult.count;
    const totalSize = rootResult.totalSize + logsResult.totalSize + cdpResult.totalSize;

    console.log('\n============================================================');
    console.log(`  汇总: ${DRY_RUN ? '将删除' : '已删除'} ${totalCount} 个文件 (${formatSize(totalSize)})`);
    console.log('============================================================');

    if (DRY_RUN && totalCount > 0) {
        console.log('\n  执行: node cleanup.js --run\n');
    }

    showUnifiedPaths();
}

if (require.main === module) {
    main();
}

/**
 * 统一 E2E 测试
 * 验证重组后所有模块路径正确、真实可用
 */

const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
function r(mod) { return require(path.join(ROOT, mod)); }

require('dotenv').config();

const results = [];
let passed = 0, failed = 0;

function sync(name, fn) {
    try {
        fn();
        console.log(`  \x1b[32mPASS\x1b[0m ${name}`);
        results.push({ name, status: 'PASS' }); passed++;
    } catch (err) {
        console.log(`  \x1b[31mFAIL\x1b[0m ${name}: ${err.message}`);
        results.push({ name, status: 'FAIL', error: err.message }); failed++;
    }
}

async function main() {
    console.log('\n============================================================');
    console.log('  E2E 测试 - 重组后验证');
    console.log('============================================================\n');

    // ===== core =====
    console.log('[core] paths.js');
    sync('paths.js 加载', () => r('./src/core/paths'));
    sync('initOutputDirs', () => r('./src/core/paths').initOutputDirs());
    sync('makeTimestamp', () => r('./src/core/paths').makeTimestamp());

    console.log('\n[core] db.js');
    sync('db.js 加载', () => r('./src/core/db'));
    sync('query 表列表', () => {
        const rows = r('./src/core/db').query("SELECT name FROM sqlite_master WHERE type='table'");
        const names = rows.map(x => x.name);
        for (const t of ['pool_emails', 'flow1_sessions', 'flow1_step_logs', 'error_snapshots']) {
            if (!names.includes(t)) throw new Error(`缺少表: ${t}`);
        }
    });
    sync('getFlow1Stats', () => r('./src/core/db').getFlow1Stats());
    sync('getIncompleteFlow1Sessions', () => r('./src/core/db').getIncompleteFlow1Sessions());

    console.log('\n[core] error-tracker.js');
    sync('error-tracker.js 加载', () => r('./src/core/error-tracker'));
    sync('ErrorCategory', () => { if (!r('./src/core/error-tracker').ErrorCategory) throw new Error(); });
    sync('classifyError', () => r('./src/core/error-tracker').classifyError('UNKNOWN'));
    sync('logInfo', () => r('./src/core/error-tracker').logInfo('E2E', 'test'));
    sync('LoginError', () => {
        const e = new (r('./src/core/error-tracker').LoginError)('x', 'Y', 'z');
        if (e.code !== 'Y') throw new Error();
    });

    console.log('\n[core] config.js');
    sync('config.js 加载', () => r('./src/core/config'));
    sync('PATHS 导出', () => { if (!r('./src/core/config').PATHS) throw new Error(); });

    // ===== browser =====
    console.log('\n[browser] driver.js');
    sync('driver.js 加载', () => r('./src/browser/driver'));
    sync('BROWSER_MODE', () => {
        const d = r('./src/browser/driver');
        if (!d.BROWSER_MODE?.PROGRAMMATIC) throw new Error();
    });
    sync('listWindows', () => r('./src/browser/driver').listWindows());
    sync('ERROR_KEEP_MS', () => {
        if (typeof r('./src/browser/driver').ERROR_KEEP_MS !== 'number') throw new Error();
    });
    sync('markError 无效ID', () => r('./src/browser/driver').markError('none'));
    sync('listAll', () => r('./src/browser/driver').listAll());

    console.log('\n[browser] bitbrowser-module/index.js');
    sync('bitbrowser-module 加载', () => r('./src/browser/bitbrowser-module'));

    console.log('\n[browser] bitbrowser-module/browser-channel.js');
    sync('browser-channel.js 加载', () => r('./src/browser/bitbrowser-module/browser-channel'));

    // ===== flows =====
    console.log('\n[flows] gpt-login.js');
    sync('gpt-login.js 加载', () => r('./src/flows/gpt-login'));
    sync('runLoginFlow 存在', () => {
        if (typeof r('./src/flows/gpt-login').runLoginFlow !== 'function') throw new Error();
    });

    console.log('\n[flows] gpt-pay.js');
    sync('gpt-pay.js 加载', () => r('./src/flows/gpt-pay'));
    sync('runLoginAndCheckout 存在', () => {
        if (typeof r('./src/flows/gpt-pay').runLoginAndCheckout !== 'function') throw new Error();
    });

    console.log('\n[flows] gpt-paypal/index.js');
    sync('gpt-paypal 加载', () => r('./src/flows/gpt-paypal'));
    sync('runLoginAndCheckout 存在', () => {
        if (typeof r('./src/flows/gpt-paypal').runLoginAndCheckout !== 'function') throw new Error();
    });

    // ===== services =====
    console.log('\n[services] wremail.js');
    sync('wremail.js 加载', () => r('./src/services/wremail'));
    sync('getCode 存在', () => {
        if (typeof r('./src/services/wremail').getCode !== 'function') throw new Error();
    });
    const wr = r('./src/services/wremail');
    try {
        const health = await wr.healthCheck();
        console.log(`  \x1b[32mPASS\x1b[0m healthCheck (wremail: ${typeof health === 'object'})`);
        results.push({ name: 'wremail healthCheck', status: 'PASS' }); passed++;
    } catch (err) {
        console.log(`  \x1b[31mFAIL\x1b[0m healthCheck: ${err.message}`);
        results.push({ name: 'wremail healthCheck', status: 'FAIL', error: err.message }); failed++;
    }

    // ===== 根目录入口 =====
    console.log('\n[entry] orchestrator.js');
    sync('orchestrator.js 加载', () => r('./orchestrator'));
    sync('orchestrator.main 存在', () => {
        if (typeof r('./orchestrator').main !== 'function') throw new Error();
    });

    console.log('\n[entry] index.js');
    sync('index.js 加载', () => r('./index'));
    sync('index.loginWithEmail 存在', () => {
        if (typeof r('./index').loginWithEmail !== 'function') throw new Error();
    });

    console.log('\n[entry] cleanup.js');
    sync('cleanup.js 加载', () => r('./cleanup'));

    // ===== 清理测试数据 =====
    console.log('\n--- 清理测试数据 ---');
    sync('删除测试会话', () => {
        const db = r('./src/core/db');
        const rows = db.query("SELECT session_id FROM flow1_sessions WHERE session_id LIKE 'e2e%'");
        for (const row of rows) {
            db.execute("DELETE FROM flow1_step_logs WHERE session_id = ?", [row.session_id]);
            db.execute("DELETE FROM flow1_sessions WHERE session_id = ?", [row.session_id]);
        }
        console.log(`  (清理了 ${rows.length} 条)`);
    });
    sync('db.close', () => r('./src/core/db').close());

    // ===== 汇总 =====
    console.log('\n============================================================');
    console.log(`  汇总: \x1b[32m${passed} PASS\x1b[0m  \x1b[31m${failed} FAIL\x1b[0m`);
    console.log('============================================================');

    if (failed > 0) {
        console.log('\n失败项:');
        for (const item of results) {
            if (item.status === 'FAIL') console.log(`  \x1b[31m✗\x1b[0m ${item.name}: ${item.error}`);
        }
        process.exit(1);
    } else {
        console.log('\n所有模块验证通过!');
        process.exit(0);
    }
}

main().catch(e => { console.error(e); process.exit(1); });

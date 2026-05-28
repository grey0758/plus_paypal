const axios = require('axios');
const fs = require('fs');

const lines = fs.readFileSync('temp', 'utf-8').trim().split('\n');
const accounts = lines.map(line => {
    const [email, password, clientId, refreshToken] = line.split('----');
    return { email, password, clientId, refreshToken };
});

console.log(`共 ${accounts.length} 个账号，开始批量测试...\n`);

async function testToken(email, clientId, refreshToken) {
    try {
        const url = `http://wremail.cc/api/GetLastEmails?email=${encodeURIComponent(email)}&clientId=${encodeURIComponent(clientId)}&refreshToken=${encodeURIComponent(refreshToken)}&num=1&boxType=1`;
        const resp = await axios.get(url, {
            headers: { accept: 'application/json', referer: 'http://wremail.cc/auth.html' },
            timeout: 15000
        });
        const code = resp.data?.code;
        if (code === 200) {
            return { status: 'OK', count: resp.data?.data?.length ?? 0 };
        } else if (code === 201) {
            return { status: 'EXPIRED', msg: 'invalid_grant / token失效' };
        } else if (code === 202) {
            return { status: 'EMPTY', msg: '收件箱为空' };
        } else if (code === 203) {
            return { status: 'ERROR', msg: '账号/密码错误' };
        } else {
            return { status: 'UNKNOWN', msg: resp.data?.message?.substring(0, 80) ?? '未知' };
        }
    } catch (e) {
        const msg = e.response?.data?.message ?? e.message;
        return { status: 'ERROR', msg: msg.substring(0, 100) };
    }
}

async function run() {
    const results = { OK: [], EXPIRED: [], EMPTY: [], ERROR: [], UNKNOWN: [] };
    for (let i = 0; i < accounts.length; i++) {
        const acc = accounts[i];
        process.stdout.write(`[${i + 1}/${accounts.length}] 测试 ${acc.email}... `);
        const result = await testToken(acc.email, acc.clientId, acc.refreshToken);
        console.log(`[${result.status}] ${result.msg ?? (result.count !== undefined ? `${result.count}封邮件` : '')}`);
        results[result.status].push({ email: acc.email, ...result });
    }

    console.log('\n========== 测试结果汇总 ==========');
    console.log(`  OK (有效)     : ${results.OK.length} 个`);
    results.OK.forEach(a => console.log(`    ${a.email}`));
    console.log(`  EXPIRED (失效): ${results.EXPIRED.length} 个`);
    results.EXPIRED.forEach(a => console.log(`    ${a.email}`));
    console.log(`  EMPTY (空箱)  : ${results.EMPTY.length} 个`);
    console.log(`  ERROR (错误)  : ${results.ERROR.length} 个`);
    console.log(`  UNKNOWN (未知) : ${results.UNKNOWN.length} 个`);
    console.log('\n有效账号可继续使用!');
}

run().catch(console.error);

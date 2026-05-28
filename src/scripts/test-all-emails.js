/**
 * 全面检查所有活跃邮箱的可用性
 * 并行请求，快速检测
 */
const axios = require('axios');
const db = require('./db');

const rows = db.getAllActiveEmails();
console.log(`共 ${rows.length} 个邮箱，开始检查...\n`);

async function testOne(row) {
    try {
        const params = new URLSearchParams({
            email: row.email,
            clientId: row.client_id,
            refreshToken: row.refresh_token,
            num: '2',
            boxType: '1',
        });
        const resp = await axios.get(`http://wremail.cc/api/GetLastEmails?${params}`, {
            timeout: 20000,
            headers: {
                accept: 'application/json',
                referer: 'http://wremail.cc/auth.html',
            }
        });
        const code = resp.data?.code;
        const msg = resp.data?.message || '';
        const data = resp.data?.data || [];

        if (code === 200) {
            const openai = data.filter(m => /openai|tm\d*\.openai/i.test(m.From || ''));
            return { email: row.email, status: 'OK', emails: data.length, openai: openai.length };
        } else if (code === 202) {
            return { email: row.email, status: 'EMPTY', emails: 0, openai: 0 };
        } else if (code === 201) {
            if (msg.includes('token') || msg.includes('Token') || msg.includes('无效') || msg.includes('过期') || msg.includes('Graph') || msg.includes('IMAP')) {
                return { email: row.email, status: 'EXPIRED', msg };
            }
            return { email: row.email, status: 'PARAM_ERR', msg };
        } else if (code === 203) {
            return { email: row.email, status: 'ERROR', msg: '账号/密码错误' };
        } else {
            return { email: row.email, status: 'UNKNOWN', msg: msg.substring(0, 80) };
        }
    } catch (e) {
        return { email: row.email, status: 'NETERR', msg: e.message.substring(0, 80) };
    }
}

async function run() {
    const results = { OK: [], EMPTY: [], EXPIRED: [], ERROR: [], UNKNOWN: [], NETERR: [], PARAM_ERR: [] };

    for (let i = 0; i < rows.length; i += 10) {
        const batch = rows.slice(i, i + 10);
        const batchResults = await Promise.all(batch.map(r => testOne(r)));

        for (const r of batchResults) {
            results[r.status].push(r);
            const icon = r.status === 'OK' ? '[OK]'
                : r.status === 'EMPTY' ? '[--]'
                : r.status === 'EXPIRED' ? '[!!]'
                : r.status === 'ERROR' ? '[XX]'
                : r.status === 'NETERR' ? '[??]' : '[??]';
            const detail = r.openai !== undefined ? ` 邮件${r.emails}封(OpenAI:${r.openai})` : (r.msg || '');
            console.log(`${icon} ${r.email.padEnd(42)} ${detail}`);
        }

        await new Promise(r => setTimeout(r, 500));
    }

    console.log('\n========== 汇总 ==========');
    console.log(`  [OK]     正常可获取:   ${results.OK.length}`);
    console.log(`  [--]     收件箱为空:   ${results.EMPTY.length}`);
    console.log(`  [!!]     Token失效:    ${results.EXPIRED.length}`);
    results.EXPIRED.forEach(r => console.log(`          ${r.email}  ${r.msg}`));
    console.log(`  [XX]     账号错误:     ${results.ERROR.length}`);
    results.ERROR.forEach(r => console.log(`          ${r.email}`));
    console.log(`  [??]     网络/未知错误: ${results.UNKNOWN.length + results.NETERR.length}`);
    results.UNKNOWN.forEach(r => console.log(`          ${r.email}  ${r.msg}`));
    results.NETERR.forEach(r => console.log(`          ${r.email}  ${r.msg}`));
}

run().catch(console.error);
